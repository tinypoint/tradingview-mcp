// Loaded by sec_regulatory.py after a JSON-encoded `request` declaration.
const { randomUUID } = await import('node:crypto');
const taskSpace = `SEC EDGAR full text ${randomUUID()}`;
const entry = 'https://www.sec.gov/edgar/search/';
const result = { task_space: taskSpace, search_url: entry };
let task, page;
const restriction = /request rate threshold exceeded|undeclared automated tool|access denied|too many requests|verify (?:that )?you are human|captcha|sign in to continue/i;

try {
  task = await createTaskSpace(taskSpace);
  page = task.page('p1');
  await page.goto(entry);
  const initial = await page.snapshot();
  if (!initial.includes('+ more search options')) {
    throw new Error(`SEC advanced search did not load: ${initial.slice(0, 600)}`);
  }
  await page.click('loc=role:link[name="+ more search options"]');
  await page.snapshot();
  await page.fill('#keywords', request.query);
  if (request.entity) await page.fill('#entity-full-form', request.entity);
  if (request.forms.length) {
    await page.click('#category-select');
    await page.snapshot();
    await page.click('text="Enter the filing types"');
    await page.snapshot();
    await page.fill('#filing-types', request.forms.join(','));
  }
  if (request.since) {
    await page.selectOption('#date-range-select', { label: 'Custom' });
    await page.fill('#date-from', request.since);
    await page.fill('#date-to', request.until);
  }
  await page.click('#search');
  await page.waitForFunction(({since, until}) => {
    const visible = (selector) => !!document.querySelector(selector)?.getClientRects().length;
    if (visible('#no-results-grid h4') || visible('#date-validation-error')) return true;
    if (!visible('#show-result-count')) return false;
    const rows = [...document.querySelectorAll('#hits tbody tr')].filter(row => row.getClientRects().length);
    return rows.length > 0 && rows.every(row => {
      const day = row.querySelector('.filed')?.innerText.trim();
      return row.querySelector('a.preview-file') && (!since || (day >= since && day <= until));
    });
  }, request, { timeout: 20000 });
  result.search_url = await page.url();
  const filters = new URLSearchParams(new URL(result.search_url).hash.replace(/^#\//, ''));
  const returnedForms = decodeURIComponent(filters.get('forms') ?? '').split(',').filter(Boolean).sort();
  const matches = (actual, expected) => actual === expected || (actual != null && decodeURIComponent(actual) === expected);
  if (!matches(filters.get('q'), request.query) || (request.entity && !matches(filters.get('entityName'), request.entity)) ||
      (request.since && (filters.get('startdt') !== request.since || filters.get('enddt') !== request.until)) ||
      returnedForms.join(',') !== [...request.forms].sort().join(',')) {
    throw new Error('SEC UI did not retain the requested filters');
  }
  const rendered = await page.evaluate(() => {
    const visible = (selector) => document.querySelector(selector)?.getClientRects().length;
    const text = (selector) => visible(selector) ? document.querySelector(selector).innerText.trim() : '';
    return {
      count: text('#show-result-count'), empty: text('#no-results-grid h4'), error: text('#date-validation-error'),
      rows: [...document.querySelectorAll('#hits tbody tr')].filter(row => row.getClientRects().length).map(row => {
        const text = (selector) => row.querySelector(selector)?.innerText.trim() || null;
        const link = row.querySelector('a.preview-file');
        return { document_url: link?.href, accession: link?.dataset.adsh, document_name: link?.dataset.fileName,
                 form_label: text('.filetype'), filing_date: text('.filed'), report_date: text('.enddate'),
                 entity: text('.entity-name'), entity_cik_label: row.querySelector('.cik')?.textContent.trim() || null };
      })
    };
  });
  if (rendered.error) throw new Error(`SEC UI: ${rendered.error}`);
  if (rendered.empty === 'No results found for your search!' && !rendered.count && !rendered.rows.length) {
    Object.assign(result, { items: [], reported_hit_count: 0, reported_hit_count_label: rendered.empty });
  } else {
    const match = rendered.count.match(/^(?:(?:more than|over)\s+)?([\d,]+)(\+)?\s+search results?\b/i);
    if (!match || !rendered.rows.length || rendered.empty) {
      throw new Error(`Unrecognized SEC results state: ${rendered.empty || rendered.count || 'no parsed count'}`);
    }
    const rows = rendered.rows.map(row => {
      const url = /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/\d+\/\d{18}\//.exec(row.document_url ?? '');
      if (!url || !/^\d{10}-\d{2}-\d{6}$/.test(row.accession ?? '') ||
          !url[0].endsWith(`/${row.accession.replaceAll('-', '')}/`) || !row.form_label ||
          !/^\d{4}-\d{2}-\d{2}$/.test(row.filing_date ?? '') ||
          (request.since && (row.filing_date < request.since || row.filing_date > request.until))) {
        throw new Error('SEC returned a result row without a verified EDGAR document link or valid date');
      }
      return { ...row, filing_url: `${url[0]}${row.accession}-index.html` };
    });
    const count = Number(match[1].replaceAll(',', ''));
    if (count === 0 || count < rows.length) throw new Error('Inconsistent SEC result count');
    Object.assign(result, { items: rows, reported_hit_count: count, reported_hit_count_label: rendered.count,
      coverage_partial: count > rows.length || !!match[2] || /more than|over|first/i.test(rendered.count) });
  }
} catch (error) {
  result.error = String(error);
  if (page) {
    try {
      result.search_url = await page.url();
      const state = await page.evaluate(() => document.body?.innerText.slice(0, 1800) || '');
      const marker = state.match(restriction);
      if (marker) result.error = `SEC access restriction: ${marker[0]}; search stopped`;
      if (marker && /captcha|verify (?:that )?you are human|sign in to continue/i.test(marker[0])) {
        await task.handOff();
      }
    } catch { /* preserve original error */ }
  }
}

console.log('SEC_SEARCH_RESULT ' + JSON.stringify(result));
