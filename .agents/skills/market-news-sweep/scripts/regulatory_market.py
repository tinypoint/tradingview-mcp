"""Official FINRA/SEC market files; no archive extraction or name-based joins."""
import argparse
import contextlib
import csv
from datetime import datetime, timezone
import fcntl
import io
import os
from pathlib import Path
import re
import stat
import tempfile
import time
from html.parser import HTMLParser
from urllib.parse import urlencode, urljoin, urlsplit
import zipfile

from sec_filings import date_arg, open_source

SEC_MARKETS = 'https://www.sec.gov/data-research/sec-markets-data/'
FTD = SEC_MARKETS + 'fails-deliver-data'
F13 = SEC_MARKETS + 'form-13f-data-sets'
FINRA = 'https://www.finra.org/finra-data/browse-catalog/'
INTEREST = FINRA + 'equity-short-interest/files'
VOLUME = FINRA + 'short-sale-volume-data/daily-short-sale-volume-files'
MAX_ARCHIVE = 512 * 1024 * 1024
MAX_TABLE = 2 * 1024 * 1024 * 1024
CUSIP = r'[A-Z0-9*@#]{9}'
SYMBOL = r'[A-Z0-9][A-Z0-9.\-/]{0,19}'


class DataError(Exception):
    pass


def pattern_arg(value, pattern):
    if not re.fullmatch(pattern, value):
        raise argparse.ArgumentTypeError(f'invalid value; expected {pattern}')
    return value


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.hrefs = []
        self.year_options = {}
        self.year_select = False
        self.option = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'a':
            href = attrs.get('href')
            if href:
                self.hrefs.append(href)
        elif tag == 'select':
            self.year_select = attrs.get('name') == 'custom_year[year]'
        elif tag == 'option' and self.year_select:
            self.option = attrs.get('value')

    def handle_data(self, data):
        if self.option is not None and re.fullmatch(r'\d{4}', data.strip()):
            self.year_options[data.strip()] = self.option

    def handle_endtag(self, tag):
        if tag == 'select':
            self.year_select = False
        elif tag == 'option':
            self.option = None


def read_catalog(catalog, out):
    out['source_urls'].append(catalog)
    with open_source(catalog, 'text/html') as response:
        raw = response.read(8 * 1024 * 1024 + 1)
    if len(raw) > 8 * 1024 * 1024:
        raise DataError('Official download catalog exceeded size cap')
    parser = Links()
    parser.feed(raw.decode('utf-8', errors='replace'))
    return parser


def download_links(catalog, out, host, path_pattern, finra_day=None):
    parser = read_catalog(catalog, out)
    if finra_day:
        year, month = finra_day[:4], finra_day[5:7]
        if year not in parser.year_options:
            raise DataError('Requested year is not present in the published FINRA download filter')
        catalog += '?' + urlencode({'custom_month[month]': month, 'custom_year[year]': parser.year_options[year]})
        parser = read_catalog(catalog, out)
    matches = []
    for href in parser.hrefs:
        url = urljoin(catalog, href)
        parsed = urlsplit(url)
        if parsed.scheme == 'https' and parsed.netloc == host and not parsed.query and not parsed.fragment:
            match = re.fullmatch(path_pattern, parsed.path)
            if match:
                matches.append((match, url))
    if not matches:
        raise DataError('No matching official files listed in the requested catalog view; publication/coverage or catalog parsing could not be confirmed')
    return matches


def bounded_copy(response, output, cap):
    total = 0
    while chunk := response.read(1024 * 1024):
        total += len(chunk)
        if total > cap:
            raise DataError('Download exceeded size cap')
        output.write(chunk)
    if not total or (response.headers.get('Content-Length') and int(response.headers['Content-Length']) != total):
        raise DataError('Empty or truncated official download')


@contextlib.contextmanager
def official_file(url, cache, cap, parse, ttl=24 * 3600):
    """Publish only fully parsed files, keep cache private, and never follow cached symlinks."""
    cache.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = cache.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022:
        raise DataError('Cache must be an owned directory without group/other write permission')
    name = urlsplit(url).path.rsplit('/', 1)[-1]
    lock_fd = os.open(cache / '.lock', os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    with os.fdopen(lock_fd, 'rb') as lock:
        if not stat.S_ISREG(os.fstat(lock.fileno()).st_mode):
            raise DataError('Cache lock must be a regular file')
        fcntl.flock(lock, fcntl.LOCK_EX)
        destination = cache / name
        if destination.exists() or destination.is_symlink():
            info = destination.lstat()
            if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid():
                raise DataError('Unsafe cache entry')
            if 0 < info.st_size <= cap and 0 <= time.time() - info.st_mtime < ttl:
                try:
                    result = parse(destination)
                except (DataError, OSError, ValueError, csv.Error, zipfile.BadZipFile):
                    # A local truncated/corrupt entry is not an official-data result.
                    pass
                else:
                    yield result, {'cache_hit': True, 'downloaded_at': utc(info.st_mtime)}
                    return
        with tempfile.NamedTemporaryFile(dir=cache, prefix='.download-') as output:
            with open_source(url) as response:
                bounded_copy(response, output, cap)
            output.flush()
            result = parse(Path(output.name))
            # Keep tempfile cleanup valid even when atomically publishing.
            staging = Path(output.name + '.ready')
            os.link(output.name, staging)
            try:
                os.replace(staging, destination)
            finally:
                staging.unlink(missing_ok=True)
        yield result, {'cache_hit': False, 'downloaded_at': utc(destination.stat().st_mtime)}


def utc(timestamp):
    return datetime.fromtimestamp(timestamp, timezone.utc).isoformat()


@contextlib.contextmanager
def member(archive, info):
    if info.file_size > MAX_TABLE:
        raise DataError('Uncompressed member exceeds size cap')
    with archive.open(info) as raw, io.TextIOWrapper(raw, encoding='utf-8-sig', errors='strict', newline='') as text:
        yield text


def table(text, delimiter, required, trailer=None):
    reader = csv.DictReader(text, delimiter=delimiter, strict=True,
                            quoting=csv.QUOTE_NONE if trailer == 'ftd' else csv.QUOTE_MINIMAL)
    if not reader.fieldnames or not set(required) <= set(reader.fieldnames):
        raise DataError(f'Unexpected file header; expected fields {", ".join(required)}')
    first = reader.fieldnames[0]
    count = 0
    end_seen = False
    quantity, total_seen = 0, False
    for row in reader:
        if trailer and all(row[key] is None for key in reader.fieldnames[1:]) and None not in row:
            record = re.fullmatch(r'(\d+)' if trailer == 'finra' else r'Trailer record count (\d+)', row[first])
            total = re.fullmatch(r'Trailer total quantity of shares (\d+)', row[first]) if trailer == 'ftd' else None
            if record and not end_seen and int(record[1]) == count:
                end_seen = True
                continue
            if total and end_seen and not total_seen and int(total[1]) == quantity:
                total_seen = True
                continue
            raise DataError('Invalid published trailer record count or total')
        if end_seen or None in row or any(row[key] is None for key in required):
            raise DataError('Truncated or malformed file row')
        count += 1
        if trailer == 'ftd':
            quantity += int(row['QUANTITY (FAILS)'])
        yield row
    if not count or (trailer == 'finra' and not end_seen) or (trailer == 'ftd' and end_seen and not total_seen):
        raise DataError('Empty data or missing end-of-file record count')


def parse_finra(path, symbols, day, kind):
    volume = kind == 'short-volume'
    required = (('Date', 'Symbol', 'ShortVolume', 'ShortExemptVolume', 'TotalVolume', 'Market') if volume else
                ('settlementDate', 'symbolCode', 'issueName', 'marketClassCode', 'currentShortPositionQuantity',
                 'previousShortPositionQuantity', 'revisionFlag'))
    items = []
    with path.open(encoding='utf-8-sig', newline='') as text:
        for row in table(text, '|', required, trailer='finra' if volume else None):
            reported, symbol = row[required[0]], row[required[1]]
            if reported != (day.replace('-', '') if volume else day):
                raise DataError('FINRA file date does not match requested date')
            if symbol not in symbols:
                continue
            if volume:
                # FINRA volumes may now include fractional shares; keep published precision.
                items.append(dict(trade_date=day, symbol=symbol, short_volume=row['ShortVolume'] or None,
                    short_exempt_volume=row['ShortExemptVolume'] or None, total_volume=row['TotalVolume'] or None,
                    market_codes=row['Market'] or None))
            else:
                items.append(dict(settlement_date=day, symbol=symbol, security=row['issueName'] or None,
                    market_class=row['marketClassCode'] or None, short_interest_shares=row['currentShortPositionQuantity'] or None,
                    previous_short_interest_shares=row['previousShortPositionQuantity'] or None,
                    days_to_cover=row.get('daysToCoverQuantity') or None, revision_flag=row['revisionFlag'] or None))
    return items


def finra_command(args, out):
    kind = args.command
    volume = kind == 'short-volume'
    catalog = VOLUME if volume else INTEREST
    prefix = ('equity/regsho/daily/CNMSshvol' if volume else 'equity/otcmarket/biweekly/shrt')
    suffix = ('txt' if volume else 'csv')
    pattern = rf'/{prefix}(\d{{8}})(?:[^/]*)\.{suffix}'
    links = download_links(catalog, out, 'cdn.finra.org', pattern, finra_day=args.date)
    day = args.date.replace('-', '')
    selected = sorted({url for match, url in links if match[1] == day})
    out['coverage'] = ('Consolidated TRF/ADF normal-hours publicly disseminated trades in exchange-listed securities; '
        'not whole-market or OTC volume. Figures are reported to FINRA, not short positions.' if volume else
        'FINRA Rule 4560 twice-monthly member firm reported balances for exchange-listed and OTC equities, '
        'published after settlement date (typically seven business days). Exact symbol, no historical identity mapping.')
    out['published_dates_seen'] = sorted({match[1] for match, _ in links}, reverse=True)
    if not selected:
        raise DataError('Requested release not found in the official catalog view; not a zero or no-position result')
    if len(selected) != 1:
        raise DataError('Multiple official files for requested date; inspect catalog for revisions: ' + ', '.join(selected))
    url = selected[0]
    out['source_urls'].append(url)
    with official_file(url, args.cache_dir, 40 * 1024 * 1024,
                       lambda path: parse_finra(path, [args.symbol], args.date, kind)) as (items, provenance):
        out['items'] = [dict(item, source_url=url) for item in items]
        out['download'] = dict(provenance, source_url=url)


def parse_ftd(path, ticker, cusip, begin, end):
    items, observed = [], set()
    with zipfile.ZipFile(path) as archive:
        entries = [info for info in archive.infolist() if re.fullmatch(r'[^/]+\.txt', info.filename, re.I)]
        if len(entries) != 1:
            raise DataError('Unexpected SEC half-month archive layout')
        with member(archive, entries[0]) as text:
            fields = ('SETTLEMENT DATE', 'CUSIP', 'SYMBOL', 'QUANTITY (FAILS)', 'DESCRIPTION', 'PRICE')
            for row in table(text, '|', fields, trailer='ftd'):
                settled, identity, symbol, fails, name, price = (row[key] for key in fields)
                day = datetime.strptime(settled, '%Y%m%d').date().isoformat()
                observed.add(day)
                if ((cusip and cusip != identity) or (ticker and ticker != symbol) or not begin <= day <= end):
                    continue
                items.append(dict(settlement_date=day, cusip=identity, symbol=symbol, outstanding_fails_shares=int(fails),
                                  security=name or None, previous_close=price if price not in ('', '.') else None))
    if not observed:
        raise DataError('SEC FTD archive has no settlement sessions')
    return items, sorted(observed)


def ftd_command(args, out):
    links = download_links(FTD, out, 'www.sec.gov', r'/files/[^?#]*\bcnsfails(\d{6}[ab])(?:_\d+)?\.zip')
    out['coverage'] = ('NSCC Continuous Net Settlement net outstanding fails at each settlement date; not daily new fails, '
        'not necessarily short sales; first half typically published at month end and second half about next month’s 15th. '
        'No record does not supply a numeric zero. Half-month releases starting July 2009.')
    selected = sorted({url for match, url in links if match[1] == args.release})
    if len(selected) != 1:
        raise DataError('Requested SEC FTD half-month release missing or ambiguous in the official download catalog')
    url = selected[0]
    out['source_urls'].append(url)
    release = args.release
    month = release[:4] + '-' + release[4:6]
    begin, end = ((month + '-01', month + '-15') if release.endswith('a') else (month + '-16', month + '-31'))
    with official_file(url, args.cache_dir, 40 * 1024 * 1024,
                       lambda path: parse_ftd(path, args.symbol, args.cusip, begin, end)) as (data, provenance):
        items, observed = data
        if any(not begin <= day <= end for day in observed):
            raise DataError('SEC fails archive contains dates outside the selected half-month')
        out['items'] = [dict(item, source_url=url) for item in items]
        out['observed_settlement_dates'] = observed
        out['download'] = dict(provenance, source_url=url)


def read_13f_table(archive, basename, required):
    infos = [item for item in archive.infolist() if item.filename == basename + '.tsv']
    if len(infos) != 1:
        raise DataError(f'13F package does not contain exactly one {basename}.tsv')
    with member(archive, infos[0]) as text:
        yield from table(text, '\t', required)


def sec_date(value):
    if not value:
        return None
    if re.fullmatch(r'\d{2}-[A-Z]{3}-\d{4}', value):
        months = 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split()
        day, month, year = value.split('-')
        return datetime(int(year), months.index(month) + 1, int(day)).date().isoformat()
    return datetime.strptime(value, '%Y-%m-%d').date().isoformat()


def parse_13f(path, cusip, security_class, report_period, include_options):
    rows, unjoined, excluded = [], 0, 0
    with zipfile.ZipFile(path) as archive:
        submissions = {row['ACCESSION_NUMBER']: row for row in read_13f_table(archive, 'SUBMISSION',
            ('ACCESSION_NUMBER', 'CIK', 'FILING_DATE', 'PERIODOFREPORT', 'SUBMISSIONTYPE'))}
        cover = {row['ACCESSION_NUMBER']: row for row in read_13f_table(archive, 'COVERPAGE',
            ('ACCESSION_NUMBER', 'FILINGMANAGER_NAME', 'REPORTCALENDARORQUARTER', 'AMENDMENTTYPE'))}
        for row in read_13f_table(archive, 'INFOTABLE', ('ACCESSION_NUMBER', 'CUSIP', 'NAMEOFISSUER', 'TITLEOFCLASS',
                'PUTCALL', 'SSHPRNAMT', 'SSHPRNAMTTYPE', 'VALUE', 'INFOTABLE_SK', 'INVESTMENTDISCRETION')):
            if row['CUSIP'].strip().upper() != cusip:
                continue
            if security_class and row['TITLEOFCLASS'].strip().upper() != security_class:
                continue
            option = row['PUTCALL'].strip().upper() or None
            if option and not include_options:
                excluded += 1
                continue
            access = row['ACCESSION_NUMBER']
            sub, meta = submissions.get(access), cover.get(access)
            if not sub or not meta or not re.fullmatch(r'\d{10}-\d{2}-\d{6}', access) or not sub['CIK'].isdigit():
                unjoined += 1
                continue
            report = sec_date(sub['PERIODOFREPORT'])
            cover_report = sec_date(meta['REPORTCALENDARORQUARTER'])
            if not report or (cover_report and report != cover_report) or not sub['FILING_DATE']:
                unjoined += 1
                continue
            if report != report_period:
                continue
            filing_date = sec_date(sub['FILING_DATE'])
            directory = f'https://www.sec.gov/Archives/edgar/data/{int(sub["CIK"])}/{access.replace("-", "")}/'
            rows.append(dict(accession=access, filing_url=directory + access + '-index.html',
                manager=meta['FILINGMANAGER_NAME'] or None, manager_cik=sub['CIK'], filing_date=filing_date,
                holdings_report_period=report, form=sub['SUBMISSIONTYPE'], amendment_type=meta['AMENDMENTTYPE'] or None,
                amendment_number=meta.get('AMENDMENTNO') or None, cusip=cusip, issuer=row['NAMEOFISSUER'],
                security_class=row['TITLEOFCLASS'], option=option, reported_quantity=row['SSHPRNAMT'] or None,
                quantity_type=row['SSHPRNAMTTYPE'] or None, reported_value_raw=row['VALUE'] or None,
                investment_discretion=row['INVESTMENTDISCRETION'] or None, other_manager_refs=row.get('OTHERMANAGER') or None,
                row_id=row['INFOTABLE_SK']))
    return rows, unjoined, excluded


def holdings_command(args, out):
    links = download_links(F13, out, 'www.sec.gov',
                           r'/files/[^?#]*/((?:\d{4}q[1-4]|\d{2}[a-z]{3}\d{4}-\d{2}[a-z]{3}\d{4})_form13f\.zip)')
    selected = sorted({url for match, url in links if match[1] == args.package + '_form13f.zip'})
    out['coverage'] = ('One SEC 13F receipt package and one holdings report date; not current ownership or an exhaustive '
        'manager roster. Holdings are quarterly, normally filed up to 45 days later. Late/confidential filings and '
        'cross-window amendments may be absent. As-filed lines are not summed; amendments may replace or add holdings. '
        'Reported value is raw (older filings in $1,000; newer form uses dollars). Check original form. Option rows '
        'when requested are explicitly marked and are never combined with other rows. No issuer-name matching.')
    out['published_packages_seen'] = list(dict.fromkeys(match[1].removesuffix('_form13f.zip') for match, _ in links))
    if len(selected) != 1:
        raise DataError('Requested 13F receipt package not found uniquely in the official download catalog')
    url = selected[0]
    out['source_urls'].append(url)
    out['package_receipt_window_label'] = args.package
    out['identity_evidence_url'] = args.identity_url
    with official_file(url, args.cache_dir, MAX_ARCHIVE, lambda path: parse_13f(
            path, args.cusip, args.security_class, args.report_period, args.include_options), ttl=7*24*3600) as (data, provenance):
        items, unjoined, excluded = data
        out['download'] = dict(provenance, source_url=url)
        out['items'] = sorted(items, key=lambda item: (item['filing_date'], item['manager_cik'], item['row_id']), reverse=True)
        out['excluded_option_rows_across_package'] = excluded
        if unjoined:
            out['errors'].append(f'{unjoined} security rows could not be joined or verified against package metadata')


def register(commands):
    def source_command(name, help_text, handler):
        sub = commands.add_parser(name, help=help_text)
        sub.set_defaults(run=handler)
        sub.add_argument('--cache-dir', type=Path, default=Path.home() / 'Library/Caches/market-news-sweep/regulatory')
        return sub

    def symbol(s):
        return pattern_arg(s.upper(), SYMBOL)

    def cusip(s):
        return pattern_arg(s.upper(), CUSIP)

    for name, title in [('short-interest', 'FINRA equity short interest balances by release settlement date'),
                        ('short-volume', 'FINRA Consolidated NMS daily short sale volume by trade date')]:
        sub = source_command(name, title, finra_command)
        sub.add_argument('symbol', type=symbol)
        sub.add_argument('--date', required=True, type=date_arg)
    ftd = source_command('fails-to-deliver', 'SEC NSCC fails-to-deliver for one published half-month', ftd_command)
    identity = ftd.add_mutually_exclusive_group(required=True)
    identity.add_argument('--symbol', type=symbol)
    identity.add_argument('--cusip', type=cusip)
    ftd.add_argument('--release', required=True, type=lambda s: pattern_arg(s, r'\d{4}(?:0[1-9]|1[0-2])[ab]'))
    holdings = source_command('holdings-13f', 'SEC 13F receipt package reverse lookup by disclosed CUSIP', holdings_command)
    holdings.add_argument('--package', required=True,
        type=lambda s: pattern_arg(s.lower(), r'\d{4}q[1-4]|\d{2}[a-z]{3}\d{4}-\d{2}[a-z]{3}\d{4}'))
    holdings.add_argument('--report-period', required=True, type=date_arg)
    holdings.add_argument('--cusip', required=True, type=cusip)
    holdings.add_argument('--security-class', type=lambda s: s.strip().upper(), help='exact Form 13F title of class, if needed')
    holdings.add_argument('--identity-url', required=True, type=lambda s: pattern_arg(s, r'https://(?:www\.)?sec\.gov/[^\s]+'),
                          help='SEC source used to independently verify security CUSIP/class; kept as provenance, not fetched')
    holdings.add_argument('--include-options', action='store_true')
