export function formatNews(command:string, value:unknown):string {
  const d=value as any;
  if(command==='news-story')return `${d.title ?? '(untitled)'}\n${d.provider ?? 'Unknown source'} · ${d.published ?? 'Unknown time'} · access: ${d.access} · paywall: ${d.paywall} · permission: ${d.permission ?? 'unspecified'}\nID: ${d.id}\nSummary: ${d.summary ?? '(none)'}\nBody supplied by service (may be incomplete): ${d.body ?? '(not available)'}\n${d.page_access ? `${d.page_source === 'desktop' ? 'Desktop page' : 'Ego Lite page'} access: ${d.page_access} · ${d.page_note}\nVisible page body: ${d.page_body ?? '(not available)'}\n` : ''}`;
  return `News ${d.symbol} · scanned: ${d.scanned} · range: ${d.scan_range.from ?? 'unknown'} to ${d.scan_range.to ?? 'unknown'} · complete: false\n` + (d.items.length?d.items.map((x:any)=>`${x.published} · ${x.provider ?? 'Unknown'} · ${x.title}\n${x.url ?? ''}\nID: ${x.id}`).join('\n\n'):'No matching headlines in the returned batch.')+'\n';
}
