export type JobLink={href:string;label:string;description?:string};
const shortcuts:Record<string,string>={
  '/admin/payments/refunds':'refund pay customer money back',
  '/admin/orders/dispatch':'courier book pickup collect parcel',
  '/admin/orders':'find order delivery delivered tracking',
  '/admin/products/publications':'hide product publish withdraw stop selling',
  '/admin/sellers':'shop applications check seller bank documents',
  '/admin/team':'staff invitation roles jobs',
  '/admin/payments':'cash courier collect bank receipts',
  '/admin/payouts':'pay seller money',
  '/admin/activity':'who changed what history',
};
export function findJobs(allowed:readonly JobLink[],query:string) {
  const words=query.trim().toLowerCase().slice(0,100).split(/\s+/).filter(Boolean);
  if(!words.length)return [];
  const matches=(value:string)=>words.every(word=>value.toLowerCase().includes(word));
  return allowed.map(link=>{
    const priority=matches(shortcuts[link.href]??'')?3:matches(link.label)?2:
      matches([shortcuts[link.href],link.label,link.description].join(' '))?1:0;
    return {link,priority};
  }).filter(item=>item.priority).sort((a,b)=>b.priority-a.priority).slice(0,7).map(item=>item.link);
}
