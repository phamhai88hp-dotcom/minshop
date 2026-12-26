// Shared view of one result of Bộ quy tắc phân loại v1.0 (the JSON of mục 11),
// in short Vietnamese for the owner (mục 14 bước 10). Used by the product form
// and by Sản phẩm → Phân loại theo quy tắc.
export const CODE={VDN:'Vuốt đắp nổi',VVT:'Vuốt vẽ tay',KDN:'Khuôn đắp nổi',BM:'Bình mộc',UNK:'Chưa xác định',OTH:'Ngoài danh mục'};
export const CONF={VERIFIED:'đã xác minh',PROBABLE:'có khả năng cao',POSSIBLE:'sơ bộ',UNKNOWN:'chưa rõ',CONFLICT:'bằng chứng mâu thuẫn'};
const ST={YES:'có',NO:'không',NOT_OBSERVABLE:'không quan sát được',NA:'không áp dụng'};
const VAL={HAND_THROWN:'vuốt tay',MOLD_FORMED:'khuôn',OTHER:'khác',UNKNOWN:'chưa rõ',RELIEF:'họa tiết nổi',PAINTING:'họa tiết vẽ',MINIMAL_RUSTIC:'phong cách mộc',MIXED:'hỗn hợp',APPLIED:'đắp/gắn riêng',INTEGRAL:'nổi liền thân',HAND_PAINTED:'vẽ tay',PRINTED_TRANSFER:'in/decal',NA:'không áp dụng',YES:'có',NO:'không'};
const p=(cls,t,tag='p')=>{const e=document.createElement(tag);if(cls)e.className=cls;e.textContent=t;return e;};
export const codeLine=c=>c.official_code!=='UNK'?`${c.official_code} (${CODE[c.official_code]})`:'UNK (chưa xác định)'+(c.candidate_codes.length?', đề xuất '+c.candidate_codes.map(x=>`${x} (${CODE[x]})`).join(', '):'');
/** Summary block: code, why, what to add, attributes, checklist rows, JSON. */
export function renderResult(box,v){
 const r=v.result,c=r.classification,a=r.attributes;
 box.append(p('font-medium','Theo quy tắc v'+r.rule_version+': '+codeLine(c)+' · mức '+CONF[c.confidence]+' · '+c.rule_ids.join(', ')+'.'));
 box.append(p('',c.reason));
 if(r.review?.status==='REOPENED')box.append(p('text-red-700','Mở lại hồ sơ: '+r.review.reason));
 if(c.missing_evidence.length)box.append(p('text-amber-700','Cần bổ sung: '+c.missing_evidence.join('; ')+'.'));
 const names=Object.entries(r.shop.name_by_code||{});
 if(names.length)box.append(p('text-xs text-muted','Tên khi nhóm được duyệt: '+names.map(([k,n])=>k+': '+n).join(' · ')+'.'));
 const d=document.createElement('details');d.className='mt-1';d.append(p('cursor-pointer text-xs text-muted','Bằng chứng AI ghi nhận','summary'));
 const at=[['Tạo thân',a.body_forming],['Trang trí chủ đạo',a.primary_decoration],['Họa tiết nổi',a.relief_present],['Cách tạo nổi',a.relief_method],['Cách vẽ',a.paint_method]];
 d.append(p('text-xs',at.map(([l,x])=>`${l}: ${VAL[x.value]??x.value} (${CONF[x.confidence]})`).join(' · ')+` · Chất lượng ảnh: ${r.input_quality}`));
 const ul=document.createElement('ul');ul.className='mt-1 space-y-0.5 text-xs';
 for(const o of r.observations){
  if(o.status==='NOT_OBSERVABLE'&&!o.description)continue;
  if(o.status==='NA')continue;
  ul.append(p(o.status==='YES'?'':'text-muted',`${o.check_id} ${ST[o.status]}${o.evidence_level?' '+o.evidence_level:''}${o.source?' ['+o.source+']':''}${o.description?': '+o.description:''}${o.alternative_explanation?' (có thể: '+o.alternative_explanation+')':''}`,'li'));
 }
 d.append(ul);
 if(r.shop.notes?.length)d.append(p('text-xs text-muted','Hệ thống đã sửa: '+r.shop.notes.join('; ')+'.'));
 const pre=document.createElement('details');pre.append(p('cursor-pointer text-xs text-muted','JSON (mục 11)','summary'));
 const code=document.createElement('pre');code.className='max-h-64 overflow-auto whitespace-pre-wrap text-[11px]';code.textContent=JSON.stringify(r,null,1);pre.append(code);d.append(pre);
 box.append(d);
}
