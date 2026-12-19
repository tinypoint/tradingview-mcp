#!/usr/bin/env python3
"""US regulatory data collection for the market-news-sweep skill."""
import argparse
from collections import defaultdict
import csv
from datetime import date
import json
from pathlib import Path
import re
import subprocess
import sys
from urllib.error import HTTPError
from urllib.parse import quote
import xml.etree.ElementTree as ET
import zipfile

from sec_filings import date_arg, get_json, open_source
import regulatory_market as market

SEC = 'https://www.sec.gov'
DATA = 'https://data.sec.gov'
TICKERS = SEC + '/files/company_tickers.json'
SEARCH = SEC + '/edgar/search/'
ACC = re.compile(r'\d{10}-\d{2}-\d{6}')
PERIODIC = {'10-K', '10-Q', '10-K/A', '10-Q/A', '20-F', '20-F/A', '40-F', '40-F/A'}
CONCEPTS = {
    'income': ('RevenueFromContractWithCustomerExcludingAssessedTax', 'Revenues', 'SalesRevenueNet',
               'GrossProfit', 'OperatingIncomeLoss', 'NetIncomeLoss'),
    'balance': ('Assets', 'Liabilities', 'StockholdersEquity', 'CashAndCashEquivalentsAtCarryingValue',
                'ShortTermBorrowings', 'LongTermDebtCurrent', 'LongTermDebtNoncurrent', 'LongTermDebt',
                'DebtCurrent', 'LongTermDebtAndFinanceLeaseObligationsCurrent',
                'LongTermDebtAndFinanceLeaseObligationsNoncurrent'),
    'cash_flow': ('NetCashProvidedByUsedInOperatingActivities', 'NetCashProvidedByUsedInInvestingActivities',
                  'NetCashProvidedByUsedInFinancingActivities', 'PaymentsToAcquirePropertyPlantAndEquipment'),
}


def source_json(out, url):
    out['source_urls'].append(url)
    return get_json(url)


def issuer(args, out):
    if args.cik:
        cik = int(args.cik)
    else:
        tickers = source_json(out, TICKERS)
        matches = [row for row in tickers.values() if row['ticker'].upper() == args.ticker.upper()]
        if len(matches) != 1:
            raise ValueError('Ticker is absent or ambiguous in current SEC mapping; use verified --cik')
        cik = int(matches[0]['cik_str'])
    out['cik'] = f'{cik:010d}'
    url = f'{DATA}/submissions/CIK{cik:010d}.json'
    sub = source_json(out, url)
    if int(sub['cik']) != cik:
        raise ValueError('SEC submissions CIK mismatch')
    out['company'] = sub['name']
    return cik, sub['filings']


def submission_rows(filings, out, since, until):
    def unpack(batch):
        required = ('filingDate', 'form', 'accessionNumber', 'reportDate', 'primaryDocument')
        if len({len(batch[key]) for key in required}) != 1:
            raise ValueError('SEC submission columns have inconsistent lengths')
        return (dict(zip(required, values)) for values in zip(*(batch[key] for key in required)))

    rows = list(unpack(filings['recent']))
    for archive in filings['files']:
        if archive['filingTo'] < since or archive['filingFrom'] > until:
            continue
        name = archive['name']
        if not re.fullmatch(r'CIK\d{10}-submissions-\d+\.json', name):
            out['errors'].append('Unexpected SEC archive filename')
            continue
        try:
            rows.extend(unpack(source_json(out, DATA + '/submissions/' + name)))
        except HTTPError as exc:
            if exc.code in (403, 429):
                raise
            out['errors'].append(f'{name}: {exc}')
        except (ValueError, KeyError, OSError) as exc:
            out['errors'].append(f'{name}: {exc}')
    return {row['accessionNumber']: row for row in rows if ACC.fullmatch(row['accessionNumber'])}


def filing_urls(cik, accession, document=None):
    directory = f'{SEC}/Archives/edgar/data/{cik}/{accession.replace("-", "")}/'
    result = {'filing_url': directory + accession + '-index.html'}
    if document and re.fullmatch(r'[\w.()-]+(?:/[\w.()-]+)?', document) and '..' not in document:
        result['primary_document_url'] = directory + quote(document)
    return result


def fact_period(concept_group, start, end, fiscal_period):
    if concept_group == 'balance':
        return 'instant' if not start else None
    if not start:
        return None
    days = (date.fromisoformat(end) - date.fromisoformat(start)).days + 1
    if 70 <= days <= 110:
        return 'single_quarter'
    if fiscal_period in ('FY', None) and 350 <= days <= 380:
        return 'annual'
    if (fiscal_period == 'Q2' and 160 <= days <= 205) or (fiscal_period == 'Q3' and 250 <= days <= 300):
        return 'year_to_date'
    return 'other_duration'


def fact_rows(facts, rows, cik, since, until, currency=None):
    # Fiscal FY/FP describes the filing, not its comparative facts. Anchor only native report ends.
    labels = defaultdict(set)
    for group in CONCEPTS.values():
        for tag in group:
            for unit_rows in facts.get(tag, {}).get('units', {}).values():
                for item in unit_rows:
                    submission = rows.get(item.get('accn'), {})
                    if (item.get('end') == submission.get('reportDate') and type(item.get('fy')) is int
                            and item.get('fp') in ('FY', 'Q1', 'Q2', 'Q3', 'Q4')):
                        labels[item['end']].add((item['fy'], item['fp']))

    result, missing = [], []
    for group, tags in CONCEPTS.items():
        for tag in tags:
            versions = defaultdict(dict)
            for unit, values in facts.get(tag, {}).get('units', {}).items():
                if not re.fullmatch(r'[A-Z]{3}', unit) or (currency and currency != unit):
                    continue
                for item in values:
                    end, start, accession = item['end'], item.get('start'), item.get('accn', '')
                    if (not since <= end <= until or item.get('form') not in PERIODIC
                            or not ACC.fullmatch(accession) or type(item.get('val')) not in (int, float)):
                        continue
                    submission = rows.get(accession, {})
                    own_label = (item.get('fy'), item.get('fp'))
                    known = labels[end]
                    year, period = (own_label if end == submission.get('reportDate') and own_label in known
                                    else next(iter(known)) if len(known) == 1 else (None, None))
                    kind = fact_period(group, start, end, period)
                    if kind is None:
                        continue
                    disclosure = {
                        'accession': accession, 'filing_date': item['filed'], 'form': item['form'],
                        'amended_form': item['form'].endswith('/A'), 'filing_report_date': submission.get('reportDate') or None,
                        **filing_urls(cik, accession, submission.get('primaryDocument')),
                    }
                    key = unit, start, end, item['val']
                    group_key = unit, start, end
                    if key not in versions[group_key]:
                        quarter = 4 if kind == 'single_quarter' and period == 'FY' else (
                            int(period[1]) if period in ('Q1', 'Q2', 'Q3', 'Q4') else None)
                        versions[group_key][key] = dict(statement=group, concept=tag, currency=unit,
                            period_start=start, period_end=end, period_kind=kind, fiscal_year=year,
                            fiscal_period=period, fiscal_quarter=quarter, value=item['val'], disclosures={})
                    versions[group_key][key]['disclosures'][accession] = disclosure
            if not versions:
                missing.append(tag)
            for values in versions.values():
                for observation in values.values():
                    observation['disclosures'] = sorted(observation['disclosures'].values(),
                        key=lambda row: (row['filing_date'], row['accession']))
                    observation['conflicting_reported_values'] = len(values) > 1
                    result.append(observation)
    result.sort(key=lambda row: (row['period_end'], row['statement'], row['concept'], row['period_start'] or ''), reverse=True)
    return result, missing


def facts_command(args, out):
    cik, filings = issuer(args, out)
    url = f'{DATA}/api/xbrl/companyfacts/CIK{cik:010d}.json'
    data = source_json(out, url)
    if int(data['cik']) != cik or not isinstance(data['facts'], dict):
        raise ValueError('Invalid SEC Company Facts response')
    rows = submission_rows(filings, out, args.since, '9999-12-31')
    out['items'], out['concepts_without_observations'] = fact_rows(
        data['facts'].get('us-gaap', {}), rows, cik, args.since, args.until, args.currency)
    out['coverage'] = ('Inclusive fact period end; consolidated SEC Company Facts US-GAAP standard monetary tags '
        'and periodic forms only. Custom/IFRS tags and unreported figures are absent. Fiscal labels use SEC report '
        'anchors when available; duration bands distinguish reported quarters, FY and YTD without deriving Q4. '
        'Equivalent amounts share disclosures; changed values are retained and are not automatically restatements. '
        'Revenue/debt tags can overlap; do not sum them.')
    # Missing individual tags are normal; no usable financial facts is a coverage gap, not evidence of their absence.
    if not out['items']:
        out['warnings'].append('No supported monetary facts for these bounds and currency')


def ownership_family(form):
    match = re.fullmatch(r'(4|144|(?:(?:SC|SCHEDULE)\s+)?13[DG])(?:\s*/\s*A)?', form.strip().upper())
    return match[1].split()[-1] if match else None


def schema_values(node, fields):
    return {name: node.findtext(path).strip() if node.findtext(path) and node.findtext(path).strip() else None
            for name, path in fields.items()}


def parse_ownership(xml, family, cik):
    root = ET.fromstring(xml)
    for node in root.iter():
        node.tag = node.tag.rsplit('}', 1)[-1]
    form = root.findtext('documentType') or root.findtext('headerData/submissionType') or ''
    if ownership_family(form) != family:
        raise ValueError('Raw XML form type did not match SEC submissions')
    issuer_xml = (root.findtext('issuer/issuerCik') if family == '4' else
                  root.findtext('formData/issuerInfo/issuerCik') if family == '144' else
                  (root.findtext('formData/coverPageHeader/issuerInfo/issuerCik') or
                   root.findtext('formData/coverPageHeader/issuerInfo/issuerCIK')))
    if not issuer_xml or not issuer_xml.strip().isdigit() or int(issuer_xml) != cik:
        raise ValueError('Raw filing did not verify the requested issuer CIK')
    if family == '4':
        reporters = [schema_values(owner, {'name': 'reportingOwnerId/rptOwnerName',
            'cik': 'reportingOwnerId/rptOwnerCik', 'officer_title': 'reportingOwnerRelationship/officerTitle'})
            for owner in root.findall('reportingOwner')]
        transactions, holdings = [], []
        for table in ('nonDerivative', 'derivative'):
            ownership = {'security': 'securityTitle/value',
                         'shares_after': 'postTransactionAmounts/sharesOwnedFollowingTransaction/value',
                         'direct_indirect': 'ownershipNature/directOrIndirectOwnership/value'}
            for row in root.findall(f'{table}Table/{table}Transaction'):
                fields = schema_values(row, {**ownership, 'transaction_date': 'transactionDate/value',
                    'code': 'transactionCoding/transactionCode', 'shares': 'transactionAmounts/transactionShares/value',
                    'price': 'transactionAmounts/transactionPricePerShare/value',
                    'acquired_disposed': 'transactionAmounts/transactionAcquiredDisposedCode/value',
                    'underlying_security': 'underlyingSecurity/underlyingSecurityTitle/value'})
                category = {'P': 'open_market_or_private_purchase', 'S': 'open_market_or_private_sale',
                            'A': 'grant_award_or_other_rule_16b3_acquisition', 'M': 'exercise_or_conversion',
                            'X': 'exercise_or_conversion', 'C': 'exercise_or_conversion', 'O': 'exercise_or_conversion',
                            'F': 'exercise_price_or_tax_payment'}.get(fields['code'], 'other_or_unclassified')
                transactions.append(dict(table=table, category=category, **fields,
                    footnote_ids=sorted({n.attrib['id'] for n in row.iter('footnoteId') if 'id' in n.attrib})))
            holdings.extend(dict(table=table, **schema_values(row, ownership))
                for row in root.findall(f'{table}Table/{table}Holding'))
        if not reporters or not (transactions or holdings):
            raise ValueError('Form 4 structured rows not recognized')
        return dict(reporters=reporters, transactions=transactions, holdings=holdings,
                    footnotes={n.attrib['id']: n.text for n in root.findall('footnotes/footnote') if 'id' in n.attrib})
    if family == '144':
        data = root.find('formData')
        parties = schema_values(data, {'seller': 'issuerInfo/nameOfPersonForWhoseAccountTheSecuritiesAreToBeSold',
                                      'notice_date': 'noticeSignature/noticeDate'})
        proposed = [schema_values(row, {'security': 'securitiesClassTitle', 'proposed_units': 'noOfUnitsSold',
             'approx_sale_date': 'approxSaleDate', 'aggregate_market_value': 'aggregateMarketValue',
             'units_outstanding': 'noOfUnitsOutstanding'}) for row in data.findall('securitiesInformation')]
        historical = [schema_values(row, {'seller': 'sellerDetails/name', 'sale_date': 'saleDate',
             'units_sold': 'amountOfSecuritiesSold'}) for row in data.findall('securitiesSoldInPast3Months')]
        if not parties['seller'] or not proposed:
            raise ValueError('Form 144 structured rows not recognized')
        return dict(**parties, proposed_sales=proposed, prior_sales_reported_separately=historical)
    header = root.find('formData/coverPageHeader')
    if family == '13D':
        paths = {'name': 'reportingPersonName', 'cik': 'reportingPersonCIK', 'aggregate_shares': 'aggregateAmountOwned',
                 'class_percent': 'percentOfClass', 'sole_voting_power': 'soleVotingPower',
                 'shared_voting_power': 'sharedVotingPower', 'sole_dispositive_power': 'soleDispositivePower',
                 'shared_dispositive_power': 'sharedDispositivePower'}
        reporters = [schema_values(row, paths) for row in root.findall('formData/reportingPersons/reportingPersonInfo')]
    else:
        paths = {'name': 'reportingPersonName', 'aggregate_shares': 'reportingPersonBeneficiallyOwnedAggregateNumberOfShares',
                 'class_percent': 'classPercent'}
        paths.update({key: 'reportingPersonBeneficiallyOwnedNumberOfShares/' + tag for key, tag in [
            ('sole_voting_power', 'soleVotingPower'), ('shared_voting_power', 'sharedVotingPower'),
            ('sole_dispositive_power', 'soleDispositivePower'), ('shared_dispositive_power', 'sharedDispositivePower')]})
        reporters = [schema_values(row, paths) for row in root.findall('.//coverPageHeaderReportingPersonDetails')]
    if not reporters or any(not row['name'] for row in reporters):
        raise ValueError('Schedule 13D/G reporting-person rows not recognized')
    return dict(**schema_values(header, {'security': 'securitiesClassTitle',
        'event_date': 'dateOfEvent' if family == '13D' else 'eventDateRequiresFilingThisStatement',
        'amendment_number': 'amendmentNo'}),
        cusips=[n.text for n in header.iter('issuerCusipNumber') if n.text], reporters=reporters)


def ownership_command(args, out):
    cik, filings = issuer(args, out)
    rows = submission_rows(filings, out, args.since, args.until)
    out['coverage'] = ('Issuer-CIK SEC submissions (recent and overlapping history), not an exhaustive ownership '
        'register. XML issuer CIK is checked independently where structured metrics are returned. Older HTML/text '
        'may be index-only; joint reporter values may overlap and are not additive. 144 notices are proposed sales.')
    pending = []
    for acc, row in sorted(rows.items(), key=lambda pair: (pair[1]['filingDate'], pair[0]), reverse=True):
        family = ownership_family(row['form'])
        if family not in args.families or not args.since <= row['filingDate'] <= args.until:
            continue
        item = dict(family=family, form=row['form'], accession=acc,
            amendment=bool(re.search(r'/\s*A\s*$', row['form'], re.I)),
            filing_date=row['filingDate'], report_date=row['reportDate'] or None,
            identity_basis='issuer_CIK_submissions_index', metrics_status='not_requested',
            **filing_urls(cik, acc, row['primaryDocument']))
        pending.append((item, row['primaryDocument']))
        out['items'].append(item)
    for index, (item, document) in enumerate(pending[:args.details]):
        if not document.lower().endswith('.xml') or not item.get('primary_document_url'):
            item['metrics_status'] = 'unstructured_index_only'
            continue
        url = item['primary_document_url']
        # SEC stylesheets are for rendering; raw XML is the filename in the same filing directory.
        if document.startswith('xsl') and '/' in document:
            url = url.rsplit('/', 2)[0] + '/' + quote(document.split('/')[-1])
        item['raw_xml_url'] = url
        try:
            with open_source(url) as response:
                xml = response.read(8 * 1024 * 1024 + 1)
            if len(xml) > 8 * 1024 * 1024 or re.search(br'<!DOCTYPE|<!ENTITY', xml, re.I):
                raise ValueError('XML exceeds size cap or contains a DTD')
            item['metrics'] = parse_ownership(xml, item['family'], cik)
            item.update(metrics_status='parsed', identity_basis='raw_filing_issuer_CIK')
        except (OSError, ValueError, ET.ParseError, AttributeError) as exc:
            item.update(metrics_status='error', metrics_error=str(exc))
            out['errors'].append(f'{url}: {exc}')
            if isinstance(exc, HTTPError) and exc.code in (403, 429):
                for remaining, _ in pending[index + 1:args.details]:
                    remaining['metrics_status'] = 'skipped_after_access_restriction'
                break
    if any(item['metrics_status'] != 'parsed' for item, _ in pending):
        out['warnings'].append('Some results provide indexed filing links only; inspect metrics_status and original filings.')
        out['coverage_partial'] = True


def search_command(args, out):
    out['source_urls'].append(SEARCH)
    out['coverage'] = ('Public SEC EDGAR full-text UI (electronic filings since 2001); first results page only. '
                       'Hits are document/attachment matches, not unique filings.')
    script = Path(__file__).with_name('sec_search.js').read_text()
    payload = json.dumps(dict(query=args.query, entity=args.company, forms=args.form,
                              since=args.since, until=args.until), ensure_ascii=True)
    result = subprocess.run(['ego-browser', 'nodejs'], input='const request = ' + payload + ';\n' + script,
                            text=True, capture_output=True, timeout=100)
    lines = [line.removeprefix('SEC_SEARCH_RESULT ') for line in (result.stdout + '\n' + result.stderr).splitlines()
             if line.startswith('SEC_SEARCH_RESULT ')]
    if result.returncode or len(lines) != 1:
        raise ValueError('Ego Browser search did not return a validated result: ' +
                         (result.stderr or result.stdout).strip()[-750:])
    page = json.loads(lines[0])
    space = page.pop('task_space')
    out['search_url'] = page.pop('search_url')
    if page.get('error'):
        out['browser_task_space'] = space
        raise ValueError(page['error'])
    out.update(page)
    try:
        cleanup = subprocess.run(['ego-browser', 'nodejs', '-e',
            f'const t=await useTaskSpace({json.dumps(space)}); await t.finish({{keep:[]}});'],
            capture_output=True, text=True, timeout=20)
        if cleanup.returncode or not re.search(r'\b(?:closed|finished)\b', cleanup.stdout + cleanup.stderr):
            out['warnings'].append(f'Ego Browser could not confirm finishing isolated task space {space}')
    except (OSError, subprocess.TimeoutExpired):
        out['warnings'].append(f'Ego Browser could not confirm finishing isolated task space {space}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    facts = commands.add_parser('facts', help='SEC US-GAAP Company Facts by period end')
    ownership = commands.add_parser('ownership', help='SEC Form 4, 144 and Schedule 13D/G by issuer')
    for command in (facts, ownership):
        ids = command.add_mutually_exclusive_group(required=True)
        ids.add_argument('ticker', nargs='?')
        ids.add_argument('--cik', type=lambda s: market.pattern_arg(s, r'\d{1,10}'))
        command.add_argument('--since', required=True, type=date_arg)
        command.add_argument('--until', required=True, type=date_arg)
    facts.add_argument('--currency', type=lambda s: market.pattern_arg(s.upper(), r'[A-Z]{3}'))
    facts.set_defaults(run=facts_command)
    ownership.add_argument('--families', nargs='+', choices=['4', '144', '13D', '13G'], default=['4', '144', '13D', '13G'])
    ownership.add_argument('--details', type=int, choices=range(0, 51), default=10, metavar='0..50')
    ownership.set_defaults(run=ownership_command)
    search = commands.add_parser('search', help='SEC full-text search in an isolated Ego Browser task space')
    search.add_argument('query', help='quote phrases inside the argument for an exact phrase')
    search.add_argument('--company', help='SEC UI entity name, ticker, or CIK')
    search.add_argument('--form', action='append', default=[], type=lambda s: market.pattern_arg(s.upper(), r'[A-Z0-9][A-Z0-9 /-]{0,34}'))
    search.add_argument('--since', type=date_arg)
    search.add_argument('--until', type=date_arg)
    search.set_defaults(run=search_command)
    market.register(commands)
    args = parser.parse_args()
    since, until = getattr(args, 'since', None), getattr(args, 'until', None)
    if (since is None) != (until is None) or (since and since > until):
        parser.error('supply both dates with --since <= --until')
    if args.command == 'search' and (not args.query.strip() or args.company is not None and not args.company.strip()):
        parser.error('keyword and any supplied company may not be blank')
    if getattr(args, 'ticker', None) and not re.fullmatch(r'[A-Z0-9][A-Z0-9.\-]{0,19}', args.ticker.upper()):
        parser.error('invalid ticker')
    out = dict(query={k: str(v) if isinstance(v, Path) else v for k, v in vars(args).items()
                      if k not in ('run', 'cache_dir')}, source_urls=[], items=[], warnings=[], errors=[])
    try:
        args.run(args, out)
    except (ValueError, KeyError, TypeError, OSError, EOFError, csv.Error, zipfile.BadZipFile,
            subprocess.TimeoutExpired, market.DataError) as exc:
        out['errors'].append(f'{type(exc).__name__}: {exc}')
    if out.pop('coverage_partial', False):
        status = 'partial'
    elif out['errors']:
        status = 'partial' if out['items'] else 'error'
    else:
        status = 'ok' if out['items'] else 'no_hits'
    out.update(status=status, complete=status in ('ok', 'no_hits'))
    print(json.dumps(out, indent=2, ensure_ascii=False))
    return 0 if out['complete'] else 2


if __name__ == '__main__':
    sys.exit(main())
