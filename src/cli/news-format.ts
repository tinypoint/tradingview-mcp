export function formatNews(command:string, value:unknown):string {
  const d=value as any;
  if(command==='news-story')return `${d.title ?? '(untitled)'}\n${d.provider ?? 'Unknown source'} · ${d.published ?? 'Unknown time'} · access: ${d.access} · paywall: ${d.paywall} · permission: ${d.permission ?? 'unspecified'}\nID: ${d.id}\nSummary: ${d.summary ?? '(none)'}\nBody supplied by service (may be incomplete): ${d.body ?? '(not available)'}\n`;
  return `News ${d.symbol} · keyword: ${d.keyword || '(all)'} · scanned: ${d.scanned} · range: ${d.scan_range.from ?? 'unknown'} to ${d.scan_range.to ?? 'unknown'} · complete: false\nTime filter: since inclusive ${d.time_filter.since_inclusive ?? 'unbounded'}; until exclusive ${d.time_filter.until_exclusive ?? 'unbounded'}\n` + (d.items.length?d.items.map((x:any)=>`${x.published} · ${x.provider ?? 'Unknown'} · ${x.title}\n${x.url ?? ''}\nID: ${x.id}`).join('\n\n'):'No matching headlines in the returned batch.')+'\n';
}
