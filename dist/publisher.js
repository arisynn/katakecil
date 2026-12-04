import {$,$$,escapeHTML as esc,icon} from './ui.js?v=20';
import {createPublisherClient} from './publisher-client.js?v=1';
const helpers=()=>import('./publisher-import.js?v=10');
const publisherIcon=name=>icon(name);
const MAX_COVER_BYTES=10_000_000;
export function createPublisher(ctx){
 const api=createPublisherClient();
 let signedIn=false,busy=false,books=[],draft=null,parts=[],prepared=null,recovery=!!globalThis.location?.hash.includes('type=recovery');
 let searchQuery='',statusFilter='all',showAllSections=false;
 const tr=(en,id)=>ctx.language()==='id'?id:en;
 const msg=(text,error=false)=>{
  const el=$('#publisher-message');
  if(!el)return;
  const content=el.querySelector('.publisher-message-text');
  if(content)content.textContent=text;else el.textContent=text;
  el.hidden=!text;el.dataset.error=String(error);el.setAttribute('role',error?'alert':'status');
  const symbol=el.querySelector('.publisher-message-symbol');
  if(symbol)symbol.innerHTML=icon(error?'info':'check');
 };
 document.addEventListener('pointerdown',event=>{if(event.target.closest?.('[data-action=publisher-toggle-password]'))event.preventDefault();});
 const emptyBook=()=>({id:'',title:'',author:'',synopsis:'',language:'id',status:'ongoing',is_published:true,cover_url:null});
 const toLocalInput=value=>{
  const ts=value?Date.parse(value):NaN;
  const d=Number.isFinite(ts)?new Date(ts):new Date();
  return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
 };
 const fromLocalInput=(value,fallback=null)=>{
  if(!value)return fallback;
  const ts=Date.parse(value);
  return Number.isFinite(ts)?new Date(ts).toISOString():fallback;
 };
 const nextDate=()=>{const d=new Date();d.setDate(d.getDate()+1);d.setHours(19,0,0,0);return toLocalInput(d.toISOString());};
 const statusLabel=status=>status==='completed'?tr('Completed','Tamat'):status==='hiatus'?tr('Hiatus','Hiatus'):tr('Ongoing','Bersambung');
 const filteredBooks=()=>books.filter(book=>{
  const q=searchQuery.trim().toLocaleLowerCase();
  const matchQuery=!q||(book.title||'').toLocaleLowerCase().includes(q)||(book.author||'').toLocaleLowerCase().includes(q);
  if(!matchQuery)return false;
  if(statusFilter==='published')return !!book.is_published;
  if(statusFilter==='draft')return !book.is_published;
  if(['ongoing','completed','hiatus'].includes(statusFilter))return book.status===statusFilter;
  return true;
 });
 function bookRowsMarkup(list){
  if(!list.length)return `<div class="publisher-empty">${icon('bookOpen')}<p>${books.length?tr('No books match that filter.','Tidak ada buku yang cocok dengan filter ini.'):tr('Upload your first EPUB to begin.','Unggah EPUB pertamamu untuk memulai.')}</p></div>`;
  return list.map(book=>`<article class="publisher-book-row"><div class="publisher-book-info"><h3>${esc(book.title)}</h3><div class="publisher-book-meta">${book.author?`<span class="publisher-book-author">${esc(book.author)}</span>`:''}<span class="publisher-status-badge" data-status="${esc(book.status)}">${statusLabel(book.status)}</span><span class="publisher-visibility" data-published="${book.is_published}"><i aria-hidden="true"></i>${book.is_published?tr('Published','Terbit'):tr('Draft','Draf')}</span></div></div><div class="publisher-book-actions"><button class="secondary" data-action="publisher-book" data-id="${esc(book.id)}">${icon('edit')}<span>${tr('Manage','Kelola')}</span></button><button class="publisher-download" data-action="publisher-download" data-id="${esc(book.id)}" aria-label="${esc(tr('Download EPUB: ','Unduh EPUB: ')+book.title)}">${icon('download')}<span>EPUB</span></button></div></article>`).join('');
 }
 function sectionStats(sections){
  const now=Date.now();let pages=0,live=0,scheduled=0,held=0;
  for(const s of sections){
   if(s.kind==='page'){pages++;continue;}
   if(!s.is_enabled){held++;continue;}
   const at=s.release_at?Date.parse(s.release_at):NaN;
   if(Number.isFinite(at)&&at>now)scheduled++;else live++;
  }
  return {pages,live,scheduled,held};
 }
 function sectionState(s){
  if(s.kind==='page')return {key:'page',label:tr('Book page','Halaman buku')};
  if(!s.is_enabled)return {key:'held',label:tr('Held','Ditahan')};
  const at=s.release_at?Date.parse(s.release_at):NaN;
  if(Number.isFinite(at)&&at>Date.now())return {key:'scheduled',label:tr('Scheduled','Terjadwal')};
  return {key:'live',label:tr('Published','Terbit')};
 }
 function loginView(){return `<div class="publisher-auth-shell"><form id="publisher-login-form" class="glass publisher-card publisher-form publisher-auth-card" novalidate>
 <div class="publisher-auth-heading"><span class="publisher-auth-emblem">${icon('edit')}</span><div><h2>${tr('Sign in','Masuk')}</h2><p>${tr('Manage your stories.','Kelola ceritamu.')}</p></div></div>
 <div class="publisher-auth-field"><label for="publisher-email">Email</label><div class="publisher-input">${publisherIcon('mail')}<input id="publisher-email" type="email" autocomplete="username" inputmode="email" autocapitalize="off" spellcheck="false" maxlength="320" placeholder="name@example.com"></div></div>
 <div class="publisher-auth-field"><div class="publisher-field-heading"><label for="publisher-password">${tr('Password','Kata sandi')}</label><button class="publisher-text-button" type="button" data-action="publisher-recover">${tr('Forgot password?','Lupa kata sandi?')}</button></div><div class="publisher-input">${icon('lock')}<input id="publisher-password" type="password" autocomplete="current-password" minlength="8" placeholder="${tr('Enter your password','Masukkan kata sandi')}"><button class="publisher-password-toggle" type="button" data-action="publisher-toggle-password" data-for="publisher-password" aria-label="${tr('Show password','Tampilkan kata sandi')}" aria-pressed="false">${publisherIcon('eye')}</button></div></div>
 <button class="primary publisher-sign-in" type="submit"><span>${tr('Sign in','Masuk')}</span>${icon('arrow')}</button>
 <div class="publisher-auth-footer"><span>${tr('First time here?','Baru pertama kali?')}</span><button class="publisher-text-button" type="button" data-action="publisher-signup">${tr('Create account','Buat akun')}</button></div>
 </form><details class="publisher-key-access"><summary>${icon('lock')}<span>${tr('Use a publisher key','Gunakan publisher key')}</span>${icon('chevron')}</summary><form id="publisher-key-form" class="publisher-form" novalidate><label>Publisher key<input id="publisher-key" type="password" autocomplete="off" autocapitalize="off" spellcheck="false"></label><button class="secondary" type="submit">${tr('Connect','Hubungkan')}</button></form></details><p class="publisher-access-note">${tr('Publisher access is reserved for the owner.','Akses publisher khusus pemilik.')}</p></div>`;}
 function dashboard(){
  const visible=filteredBooks();
  const filters=[
   ['all',tr('All','Semua')],
   ['published',tr('Published','Terbit')],
   ['draft',tr('Draft','Draf')],
   ['ongoing',tr('Ongoing','Bersambung')],
   ['completed',tr('Completed','Tamat')],
   ['hiatus',tr('Hiatus','Hiatus')],
  ];
  return `<section class="publisher-dashboard"><div class="publisher-toolbar"><button class="primary publisher-upload" data-action="publisher-upload">${icon('upload')}<span>${tr('Upload EPUB','Unggah EPUB')}</span></button><div class="publisher-toolbar-actions"><button class="icon-button" data-action="publisher-refresh" aria-label="${tr('Refresh books','Segarkan buku')}">${icon('refresh')}</button><button class="icon-button" data-action="publisher-logout" aria-label="${tr('Sign out','Keluar')}">${publisherIcon('logout')}</button></div></div>
  <div class="publisher-filter-bar"><div class="publisher-input publisher-search-input">${icon('search')}<input id="publisher-search" type="search" value="${esc(searchQuery)}" placeholder="${tr('Search title or author…','Cari judul atau penulis…')}" aria-label="${tr('Search books','Cari buku')}"></div><div class="publisher-filter-pills" role="group" aria-label="${tr('Filter books','Filter buku')}">${filters.map(([key,label])=>`<button type="button" class="publisher-filter-pill" data-action="publisher-filter" data-filter="${key}" aria-pressed="${statusFilter===key}">${label}</button>`).join('')}</div></div>
  <section class="glass publisher-library"><div class="publisher-library-heading"><h2>${tr('Books','Buku')}</h2><span class="publisher-book-count" id="publisher-book-count">${visible.length}${visible.length!==books.length?' / '+books.length:''}</span></div><div class="publisher-book-list" id="publisher-book-list">${bookRowsMarkup(visible)}</div></section><p class="publisher-hint publisher-download-note">${icon('info')}<span>${tr('Publisher EPUB downloads include unpublished chapters.','Unduhan EPUB publisher mencakup bab yang belum terbit.')}</span></p></section>`;
 }
 function existingSectionsCard(){
  if(draft.isNew&&!draft.sections.length)return '';
  const stats=sectionStats(draft.sections);
  const limit=showAllSections?draft.sections.length:40;
  const shown=draft.sections.slice(0,limit);
  return `<div class="glass publisher-card"><h2>${icon('list')}${tr('Existing chapters & schedule','Bab & jadwal saat ini')}</h2>
  <p class="publisher-section-summary">${stats.pages} ${tr('pages','halaman')} · ${stats.live} ${tr('live','terbit')} · ${stats.scheduled} ${tr('scheduled','terjadwal')} · ${stats.held} ${tr('held','ditahan')}</p>
  <div class="publisher-bulk-actions"><button class="secondary" type="button" data-action="publisher-release-next">${icon('play')}${tr('Release next episode','Rilis 1 episode berikut')}</button><button class="secondary" type="button" data-action="publisher-shift" data-days="1">+1 ${tr('day','hari')}</button><button class="secondary" type="button" data-action="publisher-shift" data-days="7">+7 ${tr('days','hari')}</button><div class="publisher-shift-custom"><input id="pub-shift-days" type="number" min="-365" max="365" value="3" aria-label="${tr('Shift days','Geser hari')}"><button class="secondary" type="button" data-action="publisher-shift-custom">${tr('Shift','Geser')}</button></div></div>
  <div class="publisher-section-list">${shown.map((section,index)=>{
   const st=sectionState(section);
   return `<div class="publisher-section-row"><div class="publisher-section-top"><span class="publisher-section-index">#${index+1}</span><input class="publisher-section-title" data-sec-title="${index}" value="${esc(section.title)}" maxlength="300" aria-label="${tr('Chapter title','Judul bab')} ${index+1}"><span class="publisher-sec-badge" data-state="${st.key}">${st.label}</span></div><div class="publisher-section-controls"><label class="publisher-inline-field"><span>${tr('Type','Jenis')}</span><select data-sec-kind="${index}"><option value="episode" ${section.kind!=='page'?'selected':''}>${tr('Episode','Episode')}</option><option value="page" ${section.kind==='page'?'selected':''}>${tr('Page','Halaman')}</option></select></label><label class="publisher-inline-field"><span>${tr('Release','Jadwal')}</span><input type="datetime-local" data-sec-date="${index}" value="${esc(section.release_at?toLocalInput(section.release_at):'')}" ${section.kind==='page'?'disabled':''}></label><div class="publisher-section-btns"><button class="secondary" type="button" data-action="publisher-sec-now" data-index="${index}" ${section.kind==='page'?'disabled':''}>${tr('Publish now','Terbit sekarang')}</button><button class="secondary" type="button" data-action="publisher-sec-toggle" data-index="${index}" ${section.kind==='page'?'disabled':''}>${section.is_enabled?tr('Hold','Tahan'):tr('Enable','Aktifkan')}</button></div></div></div>`;
  }).join('')}</div>${draft.sections.length>limit?`<button class="text-link publisher-show-all" type="button" data-action="publisher-show-all">${tr('Show all','Tampilkan semua')} (${draft.sections.length})</button>`:''}</div>`;
 }
 function editor(){
  const book=draft.book;
  const coverSrc=draft.coverPreviewUrl||book.cover_url||'';
  const langOptions=[['id','Bahasa Indonesia'],['en','English']];
  if(book.language&&!langOptions.some(([code])=>code===book.language))langOptions.push([book.language,book.language]);
  return `<form id="publisher-plan-form" class="publisher-form" novalidate><div class="glass publisher-card"><h2>${icon('bookOpen')}${draft.isNew?tr('New book','Buku baru'):esc(book.title)}</h2><div class="publisher-cover-row">${coverSrc?`<img class="publisher-cover-thumb" src="${esc(coverSrc)}" alt="${esc(book.title)}">`:`<div class="publisher-cover-placeholder">${icon('book')}</div>`}<div class="publisher-cover-meta"><strong>${tr('Book cover','Sampul buku')}</strong><small>${draft.cover?tr('New cover selected (ready to upload)','Sampul baru dipilih (siap diunggah)'):coverSrc?tr('Current cover active','Sampul saat ini aktif'):tr('No cover yet','Belum ada sampul')}</small><div class="publisher-inline"><button class="secondary" type="button" data-action="publisher-cover-file">${icon('upload')}${tr('Change cover','Ganti sampul')}</button>${draft.cover?`<button class="secondary" type="button" data-action="publisher-cover-clear">${tr('Cancel cover','Batal sampul')}</button>`:''}</div></div></div><div class="publisher-fields"><label>${tr('Title','Judul')}<input id="pub-title" value="${esc(book.title)}" maxlength="300"></label><label>${tr('Author','Penulis')}<input id="pub-author" value="${esc(book.author)}" maxlength="300"></label><label>${tr('Story status','Status cerita')}<select id="pub-status"><option value="ongoing" ${book.status==='ongoing'?'selected':''}>${tr('Ongoing','Bersambung')}</option><option value="completed" ${book.status==='completed'?'selected':''}>${tr('Completed','Tamat')}</option><option value="hiatus" ${book.status==='hiatus'?'selected':''}>${tr('Hiatus','Hiatus')}</option></select></label><label>${tr('Language','Bahasa')}<select id="pub-language">${langOptions.map(([code,label])=>`<option value="${esc(code)}" ${book.language===code?'selected':''}>${esc(label)}</option>`).join('')}</select></label><label class="publisher-field-full">${tr('Synopsis','Sinopsis')}<textarea id="pub-synopsis" rows="3" maxlength="10000" placeholder="${tr('Short story blurb…','Ringkasan singkat cerita…')}">${esc(book.synopsis||'')}</textarea></label><label class="publisher-check publisher-field-full"><input id="pub-public" type="checkbox" ${book.is_published?'checked':''}>${tr('Publish in the library','Terbitkan di Library')}</label></div><p class="publisher-hint">${tr('Completed stories publish in full. Existing release dates stay unchanged for ongoing/hiatus updates unless you edit them below.','Cerita tamat diterbitkan utuh. Jadwal lama tetap dipertahankan pada cerita bersambung/hiatus kecuali diubah di bawah.')}</p></div><div class="glass publisher-card publisher-fields" id="publisher-schedule" ${book.status==='completed'?'hidden':''}><h2>${icon('clock')}${tr('New chapter release schedule','Jadwal rilis bab baru')}</h2><label>${tr('New episodes to publish now','Episode baru yang terbit sekarang')}<input id="pub-first" type="number" min="0" max="600" value="${esc(draft.release?.first??'1')}"></label><label>${tr('Following release','Rilis berikutnya')}<input id="pub-start" type="datetime-local" value="${esc(draft.release?.start||nextDate())}"></label><label>${tr('Days between releases','Jarak rilis (hari)')}<input id="pub-interval" type="number" min="1" max="365" value="${esc(draft.release?.interval||'1')}"></label></div>${existingSectionsCard()}<div class="glass publisher-card"><h2>${icon('edit')}${tr('Import chapters & updates','Impor bab & pembaruan')}</h2><div class="publisher-inline"><button class="secondary" type="button" data-action="publisher-update-file">${icon('upload')}${tr('Import update','Impor pembaruan')}</button><button class="secondary" type="button" data-action="publisher-download" data-id="${esc(book.id)}" ${draft.isNew?'disabled':''}>${icon('download')}EPUB</button></div><p class="publisher-hint">TXT · MD · HTML · EPUB</p><div class="publisher-parts">${parts.map((part,index)=>`<div class="publisher-part"><label>${tr('Chapter','Bab')} ${index+1}<input data-pub-title="${index}" value="${esc(part.title)}" maxlength="300"></label><label>${tr('Action','Tindakan')}<select data-pub-target="${index}"><option value="?" ${part.target==='?'?'selected':''} disabled>${tr('Choose a target','Pilih tujuan')}</option><option value="new" ${part.target==='new'?'selected':''}>${tr('Add new','Tambah baru')}</option><option value="skip" ${part.target==='skip'?'selected':''}>${tr('Skip / unchanged','Lewati / tidak berubah')}</option>${draft.sections.map(s=>`<option value="${s.id}" ${part.target===s.id?'selected':''}>${esc(tr('Replace: ','Ganti: ')+s.title)}</option>`).join('')}</select></label></div>`).join('')||`<p>${tr('Choose an update file to add or replace chapters.','Pilih berkas pembaruan untuk menambah atau mengganti bab.')}</p>`}</div></div><div class="publisher-inline"><button class="secondary" type="button" data-action="publisher-cancel">${tr('Back to books','Kembali ke buku')}</button><button class="primary" type="submit">${icon('check')}${tr('Review changes','Tinjau perubahan')}</button></div></form>`;
 }
 function passwordView(){return `<form id="publisher-password-form" class="glass publisher-card publisher-form" novalidate><h2>${icon('lock')}${tr('Set a new password','Atur kata sandi baru')}</h2><label>${tr('New password','Kata sandi baru')}<input id="publisher-new-password" type="password" autocomplete="new-password" minlength="8"></label><button class="primary">${tr('Save password','Simpan kata sandi')}</button></form>`;}
 function render(){if(!ctx.active())return;ctx.mount(`<header class="settings-header"><div class="header-brand-space" aria-hidden="true"></div><div class="settings-title-row"><h1>Publisher</h1><button class="header-back" data-action="settings">${icon('left')}<span>${tr('Settings','Pengaturan')}</span></button></div></header><div class="settings-content publisher-content" data-publisher-view="${!signedIn?'login':recovery?'password':draft?'editor':'dashboard'}"><div id="publisher-message" class="publisher-message" role="status" hidden><span class="publisher-message-symbol" aria-hidden="true">${icon('info')}</span><span class="publisher-message-text"></span></div>${!signedIn?loginView():recovery?passwordView():draft?editor():dashboard()}<input type="file" id="publisher-epub-file" accept=".epub,application/epub+zip" hidden><input type="file" id="publisher-update-files" accept=".txt,.md,.markdown,.html,.htm,.xhtml,.epub" multiple hidden><input type="file" id="publisher-cover-file" accept="image/jpeg,image/png,image/webp" hidden></div>`);}
 async function run(work){if(busy)return;busy=true;const buttons=[...document.querySelectorAll('.publisher-content button:not(:disabled),.dialog [data-action=publisher-confirm]')];buttons.forEach(b=>b.disabled=true);$('.publisher-content')?.setAttribute('aria-busy','true');try{await work();}catch(error){msg(error.message||'Publisher request failed.',true);ctx.toast(error.message||'Publisher request failed.');}finally{busy=false;buttons.forEach(b=>b.disabled=false);$('.publisher-content')?.removeAttribute('aria-busy');}}
 async function list(){books=(await api.request('list')).books||[];render();}
 function clearCoverPreview(){if(draft?.coverPreviewUrl?.startsWith('blob:'))URL.revokeObjectURL(draft.coverPreviewUrl);}
 async function openBook(id){
  clearCoverPreview();showAllSections=false;
  const data=await api.request('book',{id}),h=await helpers();
  const last=Math.max(0,...data.sections.filter(s=>s.is_enabled).map(s=>Date.parse(s.release_at)||0)),next=last>Date.now()?new Date(last+86400000):null;
  const normalized=data.sections.map(s=>({...s,kind:h.sectionKind(s,data.book)}));
  draft={book:data.book,originalBook:{...data.book},sections:normalized,originalSections:normalized.map(s=>({...s})),release:{first:next?'0':'1',interval:'1',start:next?toLocalInput(next.toISOString()):nextDate()},isNew:false,sourceFile:null,cover:null,coverPreviewUrl:null};
  parts=[];prepared=null;render();
 }
 function capture(){
  if(!draft||!$('#pub-title'))return;
  draft.release={first:$('#pub-first')?.value??'1',start:$('#pub-start')?.value??nextDate(),interval:$('#pub-interval')?.value??'1'};
  draft.book={
   ...draft.book,
   title:$('#pub-title').value.trim(),
   author:$('#pub-author').value.trim(),
   synopsis:$('#pub-synopsis')?.value??draft.book.synopsis??'',
   language:$('#pub-language')?.value||draft.book.language||'id',
   status:$('#pub-status').value,
   is_published:$('#pub-public').checked,
  };
  draft.sections.forEach((s,i)=>{
   const titleInput=$(`[data-sec-title="${i}"]`);
   if(titleInput)s.title=titleInput.value.trim()||s.title;
   const kindSelect=$(`[data-sec-kind="${i}"]`);
   if(kindSelect)s.kind=kindSelect.value;
   const dateInput=$(`[data-sec-date="${i}"]`);
   if(dateInput&&!dateInput.disabled&&dateInput.value)s.release_at=fromLocalInput(dateInput.value,s.release_at);
  });
  parts.forEach((p,i)=>{
   const titleInput=$(`[data-pub-title="${i}"]`),targetSelect=$(`[data-pub-target="${i}"]`);
   if(titleInput)p.title=titleInput.value.trim();
   if(targetSelect)p.target=targetSelect.value;
  });
 }
 async function importEpub(file){
  const h=await helpers(),data=await h.importPublisherEpub(file),matches=books.filter(b=>h.normalizedTitle(b.title)===h.normalizedTitle(data.title));
  if(matches.length>1)throw Error('Several books share that title. Open the correct book and import the update there.');
  const existing=matches[0];
  if(existing){
   await openBook(existing.id);parts=h.matchUpdates(data.parts,draft.sections);draft.sourceFile=file;draft.cover=data.cover;
   if(data.cover)draft.coverPreviewUrl=URL.createObjectURL(data.cover);
  }else{
   clearCoverPreview();showAllSections=false;
   const id=(data.title.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,85)||'book')+'-'+crypto.randomUUID().slice(0,8);
   const book={...emptyBook(),id,title:data.title,author:data.author,language:data.language||'id'};
   const initial=[{id:crypto.randomUUID(),title:'Halaman Judul',content_html:`<section class="title-panel" epub:type="titlepage"><h1>${esc(book.title)}</h1><p>${esc(book.author)}</p></section>`,kind:'page',is_enabled:true,release_at:null}];
   draft={book,sections:initial,originalSections:[],isNew:true,sourceFile:file,cover:data.cover,coverPreviewUrl:data.cover?URL.createObjectURL(data.cover):null};
   parts=data.parts.map(p=>({...p,target:'new'}));
  }
  render();msg(tr('Import ready. Review chapters and release settings before publishing.','Impor siap. Tinjau bab dan pengaturan rilis sebelum menerbitkan.'));
 }
 function countSectionEdits(){
  if(draft.isNew)return 0;
  const byId=new Map(draft.originalSections.map(s=>[s.id,s]));
  let count=0;
  for(const s of draft.sections){
   const orig=byId.get(s.id);
   if(!orig)continue;
   if(orig.title!==s.title||orig.kind!==s.kind||orig.is_enabled!==s.is_enabled||orig.release_at!==s.release_at)count++;
  }
  return count;
 }
 async function review(){
  capture();
  if(draft.isNew){draft.sections[0].content_html=`<section class="title-panel" epub:type="titlepage"><h1>${esc(draft.book.title)}</h1><p>${esc(draft.book.author)}</p></section>`;}
  if(!draft.book.title||!draft.book.author)throw Error(tr('Enter a title and author.','Isi judul dan penulis.'));
  const h=await helpers();
  prepared=h.planPublication(draft.book,draft.sections,parts,{first:Number($('#pub-first').value),interval:Number($('#pub-interval').value),start:$('#pub-start').value});
  const metadataChanged=draft.originalBook&&['title','author','synopsis','language','status','is_published'].some(key=>(draft.book[key]??'')!==(draft.originalBook[key]??''));
  const editedSections=countSectionEdits();
  if(!prepared.changed.length&&!draft.isNew&&!metadataChanged&&!draft.cover&&!editedSections)throw Error(tr('No changes to apply yet.','Belum ada perubahan untuk diterapkan.'));
  ctx.show(`${ctx.heading(tr('Publish changes?','Terbitkan perubahan?'))}<p class="dialog-caption">${esc(prepared.book.title)} · ${statusLabel(prepared.book.status)}</p><div class="publisher-review">${metadataChanged?`<p>${tr('Book details updated.','Informasi buku diperbarui.')}</p>`:''}${draft.cover?`<p>${tr('Cover image updated.','Gambar sampul diperbarui.')}</p>`:''}${editedSections?`<p>${tr('Existing chapter schedule/details updated: ','Jadwal/info bab diperbarui: ')}<strong>${editedSections}</strong></p>`:''}${prepared.changed.map(change=>`<p><strong>${change.action==='add'?tr('Add','Tambah'):tr('Replace','Ganti')}</strong> ${esc(change.title)}<small>${esc(new Date(prepared.sections.find(s=>s.id===change.id).release_at).toLocaleString(ctx.language()==='id'?'id-ID':'en-GB'))}</small></p>`).join('')}</div><p class="publisher-hint">${prepared.book.is_published?tr('The published episodes will appear in the library.','Episode yang terbit akan muncul di Library.'):tr('This book remains a draft.','Buku ini tetap menjadi draf.')}</p><div class="dialog-actions"><button class="secondary" data-action="close">${tr('Cancel','Batal')}</button><button class="primary" data-action="publisher-confirm">${tr('Apply changes','Terapkan perubahan')}</button></div>`);
 }
 async function publish(){
  if(!prepared)return;
  let cover=prepared.book.cover_url;
  if(draft.cover)cover=(await api.request('cover',{id:prepared.book.id,body:draft.cover,mime:draft.cover.type})).url;
  else if(cover?.startsWith('data:image/')){const blob=await(await fetch(cover)).blob();cover=(await api.request('cover',{id:prepared.book.id,body:blob,mime:blob.type})).url;}
  if(draft.sourceFile)await api.request('source',{id:prepared.book.id,body:draft.sourceFile,mime:'application/epub+zip'});
  const payload={book:{...prepared.book,cover_url:cover},sections:prepared.sections,kinds:prepared.kinds,expected_updated_at:draft.isNew?null:draft.book.updated_at};
  payload.request_id=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(payload))))).map(n=>n.toString(16).padStart(2,'0')).join('');
  const result=await api.request('publish',{body:payload});
  if(ctx.active())ctx.close();
  clearCoverPreview();draft=null;parts=[];prepared=null;
  await list();
  msg(result.archive_ready?tr('Published. The EPUB has been updated.','Diterbitkan. EPUB sudah diperbarui.'):tr('Published. EPUB download is available; the archive can be retried.','Diterbitkan. EPUB dapat diunduh; arsip dapat dicoba ulang.'));
  ctx.updated();
 }
 function credentials(){const email=$('#publisher-email').value.trim(),password=$('#publisher-password').value;if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error(tr('Enter a valid email.','Isi email yang valid.'));return {email,password};}
 return{
  async open(){render();await run(async()=>{signedIn=await api.resume();if(signedIn)await list();});},
  action(button){
   const action=button.dataset.action;if(!action.startsWith('publisher-'))return false;
   if(action==='publisher-toggle-password'){const input=document.getElementById(button.dataset.for),show=input.type==='password';input.type=show?'text':'password';button.setAttribute('aria-pressed',String(show));button.setAttribute('aria-label',show?tr('Hide password','Sembunyikan kata sandi'):tr('Show password','Tampilkan kata sandi'));button.innerHTML=publisherIcon(show?'eyeOff':'eye');return true;}
   if(action==='publisher-upload'){$('#publisher-epub-file').click();return true;}
   if(action==='publisher-update-file'){$('#publisher-update-files').click();return true;}
   if(action==='publisher-cover-file'){$('#publisher-cover-file').click();return true;}
   if(action==='publisher-cover-clear'){clearCoverPreview();draft.cover=null;draft.coverPreviewUrl=null;render();return true;}
   if(action==='publisher-filter'){
    statusFilter=button.dataset.filter||'all';
    $$('.publisher-filter-pill').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.filter===statusFilter)));
    const visible=filteredBooks(),listEl=$('#publisher-book-list'),countEl=$('#publisher-book-count');
    if(listEl)listEl.innerHTML=bookRowsMarkup(visible);
    if(countEl)countEl.textContent=visible.length+(visible.length!==books.length?' / '+books.length:'');
    return true;
   }
   if(action==='publisher-show-all'){capture();showAllSections=true;render();return true;}
   if(action==='publisher-sec-now'&&draft){
    capture();const idx=Number(button.dataset.index);
    if(draft.sections[idx]){draft.sections[idx].is_enabled=true;draft.sections[idx].release_at=new Date().toISOString();render();msg(tr('Marked to publish now. Click Review changes to save.','Ditandai terbit sekarang. Tekan Tinjau perubahan untuk menyimpan.'));}
    return true;
   }
   if(action==='publisher-sec-toggle'&&draft){
    capture();const idx=Number(button.dataset.index);
    if(draft.sections[idx]){draft.sections[idx].is_enabled=!draft.sections[idx].is_enabled;render();}
    return true;
   }
   void run(async()=>{switch(action){
    case 'publisher-refresh':await list();break;
    case 'publisher-logout':await api.logout();signedIn=false;clearCoverPreview();draft=null;parts=[];render();break;
    case 'publisher-book':await openBook(button.dataset.id);break;
    case 'publisher-cancel':clearCoverPreview();draft=null;parts=[];render();break;
    case 'publisher-confirm':await publish();break;
    case 'publisher-release-next':{
     capture();const h=await helpers(),out=h.releaseNextEpisodes(draft.sections,1);
     draft.sections=out.sections;render();
     msg(out.released?tr('Next episode marked to publish now.','1 episode berikutnya ditandai terbit sekarang.'):tr('All episodes are already published.','Semua episode sudah terbit.'));
     break;
    }
    case 'publisher-shift':
    case 'publisher-shift-custom':{
     capture();const days=action==='publisher-shift'?Number(button.dataset.days):Number($('#pub-shift-days')?.value||0);
     const h=await helpers(),out=h.shiftUpcomingSchedule(draft.sections,days);
     draft.sections=out.sections;render();
     msg(out.shifted?tr(`Shifted ${out.shifted} upcoming episodes.`,`${out.shifted} episode mendatang digeser ${days>0?'+':''}${days} hari.`):tr('No upcoming scheduled episodes to shift.','Tidak ada episode terjadwal yang perlu digeser.'));
     break;
    }
    case 'publisher-download':{const blob=await api.request('download',{id:button.dataset.id});if(await ctx.saveFile(button.dataset.id+'.epub',blob))msg(tr('EPUB downloaded.','EPUB diunduh.'));break;}
    case 'publisher-signup':{const {email,password}=credentials();if(password.length<8)throw Error(tr('Use at least 8 characters for your password.','Kata sandi minimal 8 karakter.'));await api.signup(email,password);$('#publisher-password').value='';msg(tr('Check your email to verify the account, then return here to sign in.','Periksa email untuk verifikasi akun, lalu kembali ke sini untuk masuk.'));break;}
    case 'publisher-recover':{const {email}=credentials();await api.recover(email);msg(tr('Check your email for the password reset link.','Periksa email untuk tautan pengaturan ulang kata sandi.'));break;}
   }});
   return true;
  },
  input(el){
   if(el.id!=='publisher-search')return false;
   searchQuery=el.value||'';
   const visible=filteredBooks(),listEl=$('#publisher-book-list'),countEl=$('#publisher-book-count');
   if(listEl)listEl.innerHTML=bookRowsMarkup(visible);
   if(countEl)countEl.textContent=visible.length+(visible.length!==books.length?' / '+books.length:'');
   return true;
  },
  change(el){
   if(el.id==='pub-status'){$('#publisher-schedule').hidden=el.value==='completed';return true;}
   if(el.id==='publisher-cover-file'){
    const file=el.files?.[0];el.value='';if(!file||!draft)return true;
    void run(async()=>{
     if(!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error(tr('Cover must be JPG, PNG, or WebP.','Sampul harus JPG, PNG, atau WebP.'));
     if(file.size>MAX_COVER_BYTES)throw Error(tr('Cover must be 10 MB or smaller.','Ukuran sampul maksimal 10 MB.'));
     clearCoverPreview();draft.cover=file;draft.coverPreviewUrl=URL.createObjectURL(file);capture();render();
     msg(tr('New cover ready. Click Review changes to save.','Sampul baru siap. Tekan Tinjau perubahan untuk menyimpan.'));
    });
    return true;
   }
   if(!['publisher-epub-file','publisher-update-files'].includes(el.id))return false;
   const files=[...(el.files||[])];if(!files.length)return true;
   void run(async()=>{
    if(el.id==='publisher-epub-file')await importEpub(files[0]);
    else{
     capture();const h=await helpers(),incoming=[];
     for(const file of files){
      if(/\.epub$/i.test(file.name)){const data=await h.importPublisherEpub(file);incoming.push(...data.parts);draft.sourceFile=file;if(data.cover){clearCoverPreview();draft.cover=data.cover;draft.coverPreviewUrl=URL.createObjectURL(data.cover);}}
      else incoming.push(...await h.importChapterFile(file));
     }
     parts=h.matchUpdates(incoming,draft.sections);render();
     msg(tr('Update ready. Check every replacement before applying.','Pembaruan siap. Periksa setiap penggantian sebelum menerapkan.'));
    }
   });
   return true;
  },
  submit(event){
   if(!['publisher-login-form','publisher-key-form','publisher-plan-form','publisher-password-form'].includes(event.target.id))return false;
   event.preventDefault();
   void run(async()=>{
    if(event.target.id==='publisher-plan-form'){await review();return;}
    if(event.target.id==='publisher-password-form'){const value=$('#publisher-new-password').value;if(value.length<8)throw Error('Use at least 8 characters.');await api.updatePassword(value);recovery=false;await list();return;}
    if(event.target.id==='publisher-key-form')await api.loginKey($('#publisher-key').value);else{const {email,password}=credentials();await api.login(email,password);}
    signedIn=true;await list();
   });
   return true;
  },
 };
}
