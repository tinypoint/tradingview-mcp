#!/usr/bin/env python3
"""Retrieve SEC submissions for a ticker, with inclusive filing-date bounds."""
import argparse, contextlib, datetime as dt, fcntl, json, os, re, sys, time, urllib.error, urllib.request

UA = 'Cindy market-news-sweep/1.0 feedback@cindy.app'
FORMS = {'8-K', '10-Q', '10-K'}

@contextlib.contextmanager
def open_source(url, accept='*/*'):
    # Serialize all invocations of this tool; overall SEC limits also apply to other software.
    lockpath = os.path.join('/tmp', 'cindy-market-news-sweep-sec-rate.lock')
    with open(lockpath, 'a+') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        lock.seek(0)
        try: last = float(lock.read() or 0)
        except ValueError: last = 0
        time.sleep(max(0, 1.0 - (time.time() - last)))
        lock.seek(0); lock.truncate(); lock.write(str(time.time())); lock.flush()
        req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': accept, 'Accept-Encoding':'identity'})
        with urllib.request.urlopen(req, timeout=30) as response:
            yield response

def get_json(url):
    with open_source(url, 'application/json') as response:
        return json.load(response)

def date_arg(s):
    try: return dt.date.fromisoformat(s).isoformat()
    except ValueError: raise argparse.ArgumentTypeError('expected YYYY-MM-DD')

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('ticker'); p.add_argument('--since', required=True, type=date_arg); p.add_argument('--until', required=True, type=date_arg)
    args = p.parse_args(); ticker = args.ticker.strip().upper()
    if not re.fullmatch(r'[A-Z0-9][A-Z0-9.\-]{0,19}', ticker): p.error('ticker must be a nonempty symbol')
    if args.since > args.until: p.error('--since must not be after --until')
    out = {'source':'SEC EDGAR submissions', 'ticker':ticker, 'since':args.since, 'until':args.until, 'date_filter':'inclusive filingDate (US SEC calendar date)', 'forms':sorted(FORMS), 'items':[], 'complete':False, 'errors':[], 'warnings':[], 'files_fetched':[]}
    try:
        table = get_json('https://www.sec.gov/files/company_tickers.json')
        matches = [v for v in table.values() if str(v.get('ticker','')).upper()==ticker]
        if len(matches) != 1:
            out['status'] = 'unknown_ticker' if not matches else 'ambiguous_ticker'
            out['warnings'].append('Ticker mapping is current, not a complete historical symbol directory; no filing conclusion can be drawn.')
            print(json.dumps(out, indent=2)); return 2
        cik = int(matches[0]['cik_str']); out.update(cik=f'{cik:010d}', company=matches[0]['title'])
        sub = get_json(f'https://data.sec.gov/submissions/CIK{cik:010d}.json')
        data = sub['filings']['recent']; batches = [data]; out['files_fetched'].append(f'CIK{cik:010d}.json')
        for f in sub['filings'].get('files',[]):
            if f.get('filingTo','') < args.since or f.get('filingFrom','9999') > args.until: continue
            name=f['name']
            if not re.fullmatch(r'CIK\d{10}-submissions-\d+\.json',name):
                out['errors'].append('Unexpected archive filename'); continue
            try:
                batches.append(get_json('https://data.sec.gov/submissions/'+name)); out['files_fetched'].append(name)
            except Exception as exc:
                out['errors'].append(f'{name}: {type(exc).__name__}: {exc}')
                if isinstance(exc, urllib.error.HTTPError) and exc.code in (403, 429): break
        for b in batches:
            for i, form in enumerate(b['form']):
                date=b['filingDate'][i]
                if form not in FORMS or not args.since <= date <= args.until: continue
                def field(k):
                    vals=b.get(k,[]); return vals[i] if i<len(vals) else None
                acc=field('accessionNumber'); doc=field('primaryDocument')
                url=f'https://www.sec.gov/Archives/edgar/data/{cik}/{acc.replace("-", "")}/{doc}' if acc and doc else None
                out['items'].append({'form':form,'filing_date':date,'accepted_at':field('acceptanceDateTime'),'report_date':field('reportDate') or None,'accession':acc,'primary_document_url':url})
        out['items'].sort(key=lambda x:(x['filing_date'],x['accepted_at'] or ''),reverse=True)
        out['status']='partial' if out['errors'] else 'ok'; out['complete']=not out['errors']
        out['warnings'].append('Coverage is limited to this CIK and forms 8-K, 10-Q, 10-K as indexed by SEC at request time; amendments and company events without filings are excluded. Current ticker mapping may omit historical symbols.')
    except Exception as exc:
        out['status']='error'; out['errors'].append(f'{type(exc).__name__}: {exc}')
    print(json.dumps(out, indent=2)); return 0 if out['status']=='ok' else 2

if __name__=='__main__': sys.exit(main())
