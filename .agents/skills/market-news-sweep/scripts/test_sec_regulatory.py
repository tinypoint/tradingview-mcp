"""Offline regressions for regulatory dates, identity, and failure semantics."""
import contextlib
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
import zipfile

import regulatory_market as market
import sec_regulatory as sec


class FactsTests(unittest.TestCase):
    def test_periods_conflicts_currency_and_duplicate_disclosure(self):
        a, b, c = ('0000000001-24-000001', '0000000001-24-000002', '0000000001-25-000001')
        end = '2024-06-30'
        row = dict(end=end, start='2024-01-01', fy=2024, fp='Q2', filed='2024-08-01', form='10-Q', val=100, accn=a)
        comparative = dict(row, accn=c, filed='2025-08-01', fy=2025)
        actual_quarter = dict(row, start='2024-04-01', val=80)
        amended = dict(row, val=101, form='10-Q/A', accn=b, filed='2024-08-02')
        facts = {'NetCashProvidedByUsedInOperatingActivities': {'units': {
            'USD': [comparative, row, amended, actual_quarter], 'CAD': [dict(row, val=300)], 'shares': [row]}}}
        submissions = {a: {'reportDate': end}, b: {'reportDate': end}, c: {'reportDate': '2025-06-30'}}
        rows, missing = sec.fact_rows(facts, submissions, 1, '2024-01-01', end)
        observations = {(item['currency'], item['value']): item for item in rows}
        self.assertEqual(len(rows), 4)
        self.assertIn('LongTermDebt', missing)
        self.assertEqual(observations['USD', 80]['period_kind'], 'single_quarter')
        ytd = observations['USD', 100]
        self.assertEqual((ytd['period_kind'], ytd['fiscal_year'], ytd['fiscal_quarter']), ('year_to_date', 2024, 2))
        self.assertEqual([item['accession'] for item in ytd['disclosures']], [a, c])
        self.assertTrue(ytd['conflicting_reported_values'])
        self.assertTrue(observations['USD', 101]['disclosures'][0]['amended_form'])
        self.assertFalse(observations['CAD', 300]['conflicting_reported_values'])
        self.assertNotEqual(sec.fact_period('cash_flow', '2024-01-01', end, None), 'single_quarter')


class OwnershipTests(unittest.TestCase):
    def test_joint_schedule_and_issuer_cik(self):
        reporters = ''.join(f'<reportingPersonInfo><reportingPersonName>{name}</reportingPersonName>'
                            '<aggregateAmountOwned>50</aggregateAmountOwned></reportingPersonInfo>'
                            for name in ('One', 'Two'))
        xml = ('<edgarSubmission xmlns="urn:example"><headerData><submissionType>SCHEDULE 13D/A</submissionType></headerData>'
               '<formData><coverPageHeader><issuerInfo><issuerCIK>0000000123</issuerCIK></issuerInfo></coverPageHeader>'
               f'<reportingPersons>{reporters}</reportingPersons></formData></edgarSubmission>')
        parsed = sec.parse_ownership(xml, '13D', 123)
        self.assertEqual([(r['name'], r['aggregate_shares']) for r in parsed['reporters']], [('One', '50'), ('Two', '50')])
        self.assertEqual(sec.ownership_family('SC 13G / A'), '13G')
        self.assertEqual(sec.ownership_family('144/A'), '144')
        with self.assertRaisesRegex(ValueError, 'issuer CIK'):
            sec.parse_ownership(xml, '13D', 456)


class SourceTests(unittest.TestCase):
    def test_unavailable_search_is_not_empty_success(self):
        process = subprocess.CompletedProcess([], 0, '', 'SEC_SEARCH_RESULT ' + json.dumps({
            'task_space': 'isolated', 'search_url': sec.SEARCH, 'error': 'SEC access restriction: Access Denied'}))
        args = ['sec_regulatory.py', 'search', 'apple']
        with patch.object(sec.sys, 'argv', args), patch.object(sec.subprocess, 'run', return_value=process) as browser:
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                self.assertEqual(sec.main(), 2)
        browser.assert_called_once()
        result = json.loads(output.getvalue())
        self.assertEqual(result['status'], 'error')
        self.assertFalse(result['complete'])

    def test_access_denied_does_not_cache_or_retry(self):
        url = 'https://www.sec.gov/files/example.zip'
        with tempfile.TemporaryDirectory() as directory:
            cache = Path(directory)
            error = HTTPError(url, 429, 'Too Many Requests', None, None)
            with patch.object(market, 'open_source', side_effect=error) as request:
                with self.assertRaises(HTTPError), market.official_file(url, cache, 100, lambda path: None):
                    pass
                request.assert_called_once()
            self.assertFalse((cache / 'example.zip').exists())

    def test_ftd_trailer_and_no_matching_security(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'ftd.zip'
            header = 'SETTLEMENT DATE|CUSIP|SYMBOL|QUANTITY (FAILS)|DESCRIPTION|PRICE\n'
            body = '20261116|037833100|AAPL|2|APPLE|.\nTrailer record count 1\nTrailer total quantity of shares '
            with zipfile.ZipFile(path, 'w') as archive:
                archive.writestr('raw.txt', header + body + '2\n')
            result = market.parse_ftd(path, None, '000000000', '2026-11-16', '2026-11-30')
            self.assertEqual(result, ([], ['2026-11-16']))
            with zipfile.ZipFile(path, 'w') as archive:
                archive.writestr('raw.txt', header + body + '99\n')
            with self.assertRaises(market.DataError):
                market.parse_ftd(path, None, '037833100', '2026-11-16', '2026-11-30')

    def test_13f_exact_identity_report_date_and_amendments(self):
        a, b, c = [f'0000000001-26-00000{i}' for i in range(1, 4)]
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / '13f.zip'
            with zipfile.ZipFile(path, 'w') as archive:
                archive.writestr('SUBMISSION.tsv', 'ACCESSION_NUMBER\tCIK\tFILING_DATE\tPERIODOFREPORT\tSUBMISSIONTYPE\n'
                    f'{a}\t1\t10-OCT-2026\t30-SEP-2026\t13F-HR\n{b}\t1\t12-OCT-2026\t30-SEP-2026\t13F-HR/A\n'
                    f'{c}\t1\t14-OCT-2026\t30-JUN-2026\t13F-HR\n')
                archive.writestr('COVERPAGE.tsv', 'ACCESSION_NUMBER\tFILINGMANAGER_NAME\tREPORTCALENDARORQUARTER\tAMENDMENTTYPE\n'
                    f'{a}\tManager\t30-SEP-2026\t\n{b}\tManager\t30-SEP-2026\tRESTATEMENT\n{c}\tManager\t30-JUN-2026\t\n')
                header = 'ACCESSION_NUMBER\tCUSIP\tNAMEOFISSUER\tTITLEOFCLASS\tPUTCALL\tSSHPRNAMT\tSSHPRNAMTTYPE\tVALUE\tINFOTABLE_SK\tINVESTMENTDISCRETION\n'
                def line(acc, number, security='037833100', stock_class='COM', option=''):
                    return f'{acc}\t{security}\tApple\t{stock_class}\t{option}\t10\tSH\t500\t{number}\tSOLE\n'
                archive.writestr('INFOTABLE.tsv', header + line(a, 1) + line(b, 2) + line(b, 3, security='037833101') +
                    line(b, 4, stock_class='PREF') + line(b, 5, option='Call') + line(c, 6))
            rows, failures, excluded = market.parse_13f(path, '037833100', 'COM', '2026-09-30', False)
            self.assertEqual((failures, excluded), (0, 1))
            self.assertEqual([(r['row_id'], r['amendment_type']) for r in rows], [('1', None), ('2', 'RESTATEMENT')])
            rows, _, _ = market.parse_13f(path, '037833100', 'COM', '2026-09-30', True)
            self.assertEqual([r['option'] for r in rows], [None, None, 'CALL'])


if __name__ == '__main__':
    unittest.main()
