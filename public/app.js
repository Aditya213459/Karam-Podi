const state = {
  user:null, token:sessionStorage.getItem('kp_token') || '', view:'dashboard',
  tables:[], menu:[], kitchen:[], requests:[], dashboard:null, reports:null,
  selectedTable:null, cart:[], waiterCategory:'All', billing:null
};

const $ = s => document.querySelector(s);
const money = n => '₹' + Number(n || 0).toFixed(0);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c]));
const heat = n => '🔥'.repeat(Math.max(0, Math.min(5, Number(n || 0))));
const roleLabel = r => ({ADMIN:'Admin',MANAGER:'Manager',WAITER:'Waiter',KITCHEN:'Kitchen',BILLING:'Billing'}[r] || r);

async function api(path, options={}) {
  const opts = Object.assign({}, options, {headers:Object.assign({'Content-Type':'application/json'}, options.headers||{})});
  if (state.token) opts.headers.Authorization = 'Bearer ' + state.token;
  const res = await fetch(path, opts);
  let json; try { json = await res.json(); } catch (_) { throw new Error('Server returned an invalid response'); }
  if (!json.ok) throw new Error(json.error?.message || 'Request failed');
  return json.data;
}
function toast(message, type='ok') {
  const el = $('#toast'); el.textContent = message; el.className = 'toast show ' + type;
  clearTimeout(window.__toast); window.__toast = setTimeout(()=>el.className='toast', 2600);
}
function can(...roles){ return state.user && roles.includes(state.user.role); }
function setActiveNav(){
  document.querySelectorAll('.nav').forEach(b=>b.classList.toggle('active', b.dataset.view===state.view));
}
function goto(view){
  state.view=view; setActiveNav(); renderView();
  if (innerWidth < 900) $('#sidebar')?.classList.remove('open');
}
function modal(title, body, actions='') {
  $('#modalRoot').innerHTML = '<div class="modal-backdrop" id="modalBackdrop"><div class="modal-card"><button class="modal-x" id="modalClose">×</button><div class="eyebrow">KAARAM PODI</div><h2>'+title+'</h2>'+body+(actions?'<div class="modal-actions">'+actions+'</div>':'')+'</div></div>';
  $('#modalClose').onclick = closeModal;
  $('#modalBackdrop').addEventListener('click', e=>{if(e.target.id==='modalBackdrop')closeModal()});
}
function closeModal(){ $('#modalRoot').innerHTML=''; }

async function loadCore(){
  const [d,t,m,k,r] = await Promise.all([
    api('/api/dashboard'),api('/api/tables'),api('/api/menu'),api('/api/kitchen'),api('/api/requests')
  ]);
  state.dashboard=d; state.tables=t; state.menu=m; state.kitchen=k; state.requests=r;
}
async function loadReports(){ state.reports=await api('/api/reports'); }
function connectEvents(){
  if(!state.token) return;
  const es=new EventSource('/api/events?token='+encodeURIComponent(state.token));
  es.addEventListener('ready',()=>$('#livePill').classList.add('live'));
  ['order','kitchen','request','payment','table','menu'].forEach(type=>es.addEventListener(type, async()=>{try{await loadCore();if(state.view==='billing'&&state.selectedTable)await loadBilling(state.selectedTable);renderView();}catch(_){}}));
  es.onerror=()=>$('#livePill').classList.remove('live');
}

async function login(e){
  e.preventDefault(); $('#loginError').classList.add('hidden');
  try{
    const d=await api('/api/login',{method:'POST',body:JSON.stringify({username:$('#username').value.trim(),password:$('#password').value})});
    state.token=d.token; state.user=d.user; sessionStorage.setItem('kp_token',state.token);
    await loadCore(); showApp(); connectEvents();
  }catch(err){$('#loginError').textContent=err.message;$('#loginError').classList.remove('hidden')}
}
async function boot(){
  if(!state.token) return;
  try{const me=await api('/api/me');state.user=me.user;await loadCore();showApp();connectEvents();}
  catch(_){sessionStorage.removeItem('kp_token');state.token='';}
}
function showApp(){
  $('#login').classList.add('hidden'); $('#app').classList.remove('hidden');
  if(!state.user) state.user={name:'Staff',role:'WAITER'};
  $('#userName').textContent=state.user.name||'Staff'; $('#userRole').textContent=roleLabel(state.user.role);
  $('#avatar').textContent=(state.user.name||'O').slice(0,1).toUpperCase();
  renderView();
}
function logout(){sessionStorage.removeItem('kp_token');location.reload()}

function renderView(){
  try{
    setActiveNav();
    const views={dashboard:renderDashboard,tables:renderTables,waiter:renderWaiter,kitchen:renderKitchen,billing:renderBilling,menu:renderMenu,staff:renderStaff,reports:renderReports};
    (views[state.view]||renderDashboard)();
  }catch(err){
    console.error('POS render error:',err);
    const view=$('#view');
    if(view) view.innerHTML='<section class="fatal-panel"><span class="eyebrow">POS ERROR</span><h2>The screen could not render.</h2><p>'+esc(err?.message||err)+'</p><button class="btn primary" onclick="location.reload()">Reload POS</button></section>';
  }
}

function renderKots(kots){
  if(!kots.length) return '<div class="empty">No active kitchen tickets.</div>';
  return '<div class="request-list">'+kots.map(k=>{
    const t=state.tables.find(x=>x.id===k.tableId);
    const age=Math.max(0,Math.round((Date.now()-new Date(k.createdAt))/60000));
    return '<div class="request-row"><div><span class="request-table">KOT #'+String(k.number).padStart(3,'0')+'</span><b>Table '+(t?.number||'?')+' · Round '+String(k.round).padStart(2,'0')+'</b><small>'+k.items.map(i=>i.qty+'× '+esc(i.name)).join(' · ')+'</small></div><div class="request-actions"><span class="timer">'+age+' min</span><button class="btn tiny" data-dash-kot="'+k.id+'">'+esc(k.status)+'</button></div></div>';
  }).join('')+'</div>';
}

function renderDashboard(){
  const d=state.dashboard||{};
  const pendingReq=state.requests.filter(r=>r.status==='PENDING');
  const active=state.tables.filter(t=>t.status!=='AVAILABLE');
  $('#view').innerHTML =
  '<div class="page-head"><div><span class="eyebrow">COMMAND CENTER</span><h1>Good '+(new Date().getHours()<12?'morning':new Date().getHours()<18?'afternoon':'evening')+', '+esc(state.user.name)+'.</h1><p>One glance at the floor, fire and money.</p></div><button class="btn primary" id="refreshBtn">↻ Refresh</button></div>'+
  '<div class="stat-grid">'+stat('Tables',d.activeTables||0,'occupied right now','tables')+stat('Open orders',d.openOrders||0,'not yet settled','orders')+stat('Kitchen',d.pendingKots||0,'active tickets','hot')+stat('Requests',d.pendingRequests||0,'waiting for floor','request')+stat('Today',money(d.revenue),'payments captured','rupee')+'</div>'+
  '<div class="dash-grid"><section class="panel"><div class="panel-head"><div><span class="eyebrow">FLOOR</span><h3>Live table pulse</h3></div><button class="link-btn" id="allTables">Open floor →</button></div><div class="mini-tables">'+active.slice(0,10).map(tableMini).join('')+(active.length?'':'<div class="empty">All 12 tables are available.</div>')+'</div></section>'+
  '<section class="panel"><div class="panel-head"><div><span class="eyebrow">CUSTOMER QUEUE</span><h3>Waiting requests</h3></div><button class="link-btn" id="allRequests">See requests →</button></div>'+renderRequestRows(pendingReq.slice(0,5))+'</section></div>'+
  '<section class="panel"><div class="panel-head"><div><span class="eyebrow">KITCHEN</span><h3>Active KOTs</h3></div><button class="link-btn" id="allKitchen">Open KDS →</button></div>'+renderKots(state.kitchen.filter(k=>!['SERVED','VOID'].includes(k.status)).slice(-6))+'</section>';
  $('#refreshBtn').onclick=async()=>{await loadCore();renderView()}; $('#allTables').onclick=()=>goto('tables'); $('#allRequests').onclick=()=>goto('waiter'); $('#allKitchen').onclick=()=>goto('kitchen');
  bindTableMini();
}
function stat(label,value,sub,icon){return '<div class="stat"><div class="stat-icon">'+({tables:'▦',orders:'✦',hot:'◫',request:'!',rupee:'₹'}[icon]||'•')+'</div><span>'+label+'</span><strong>'+value+'</strong><small>'+sub+'</small></div>'}
function tableMini(t){return '<button class="mini-table '+t.status.toLowerCase()+'" data-table="'+t.id+'"><b>T'+t.number+'</b><small>'+t.status.replace('_',' ')+'</small></button>'}
function bindTableMini(){document.querySelectorAll('[data-table]').forEach(x=>x.onclick=()=>{state.selectedTable=x.dataset.table;goto('waiter')})}

function renderTables(){
  $('#view').innerHTML='<div class="page-head"><div><span class="eyebrow">FLOOR MAP</span><h1>Tables</h1><p>Open a table, follow its live state, and keep every round in one session.</p></div><div class="head-actions"><span class="legend"><i class="dot available"></i>Available <i class="dot occupied"></i>Occupied <i class="dot ready"></i>Ready <i class="dot bill"></i>Bill</span></div></div>'+
  '<div class="table-layout"><section class="floor-grid">'+state.tables.map(t=>'<button class="floor-table '+t.status.toLowerCase()+'" data-ft="'+t.id+'"><span class="table-num">'+String(t.number).padStart(2,'0')+'</span><span>T'+t.number+'</span><small>'+t.seats+' seats · '+t.status.replace('_',' ')+'</small>'+(t.due?'<em>'+money(t.due)+' due</em>':'')+'</button>').join('')+'</section><aside class="table-detail panel" id="tableDetail"><div class="empty">Select a table.</div></aside></div>';
  document.querySelectorAll('[data-ft]').forEach(x=>x.onclick=()=>openTableDetail(x.dataset.ft));
}
async function openTableDetail(id){
  const t=state.tables.find(x=>x.id===id); if(!t)return;
  const b=await api('/api/billing/'+id);
  $('#tableDetail').innerHTML='<div class="detail-top"><div><span class="eyebrow">TABLE '+String(t.number).padStart(2,'0')+'</span><h2>'+t.seats+' seats</h2></div><span class="status-chip '+t.status.toLowerCase()+'">'+t.status.replace('_',' ')+'</span></div>'+
  '<div class="detail-stat"><span>Session</span><b>'+(b.session?'Round '+b.session.round:'Not opened')+'</b></div><div class="detail-stat"><span>Total due</span><b>'+money(b.due||0)+'</b></div>'+
  '<div class="stack-buttons">'+(t.status==='AVAILABLE'?'<button class="btn primary" id="openT">Open table</button>':'<button class="btn primary" id="orderT">Take order</button>')+(b.session&&b.due>0?'<button class="btn gold" id="billT">Request bill</button>':'')+
  '<a class="qr-link" target="_blank" href="/customer?table='+encodeURIComponent(t.id)+'&token='+encodeURIComponent(t.qrToken)+'">Open customer QR link ↗</a></div>'+
  '<div class="rounds"><h4>Session rounds</h4>'+(b.orders.length?b.orders.map(o=>'<div class="round-card"><div><b>Round '+o.round+'</b><small>'+new Date(o.createdAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})+' · '+o.status+'</small></div><strong>'+money(o.items.reduce((a,i)=>a+i.total,0))+'</strong></div>').join(''):'<div class="empty">No orders yet.</div>')+'</div>';
  $('#openT')?.addEventListener('click',async()=>{await api('/api/tables/'+id+'/open',{method:'POST'});await loadCore();openTableDetail(id);toast('Table '+t.number+' opened')});
  $('#orderT')?.addEventListener('click',()=>{state.selectedTable=id;goto('waiter')});
  $('#billT')?.addEventListener('click',async()=>{await api('/api/tables/'+id+'/bill',{method:'POST'});await loadCore();openTableDetail(id);toast('Bill requested')});
}

function renderWaiter(){
  const cats=['All',...new Set(state.menu.map(m=>m.category))];
  const filtered=state.menu.filter(m=>m.available&&(state.waiterCategory==='All'||m.category===state.waiterCategory));
  const table=state.tables.find(t=>t.id===state.selectedTable);
  $('#view').innerHTML='<div class="page-head compact"><div><span class="eyebrow">FLOOR TERMINAL</span><h1>Waiter POS</h1><p>Build a round fast. Fire it once the guest is ready.</p></div><div class="head-actions">'+
  '<button class="selectish" id="tableSelect">'+(table?'Table '+table.number:'Choose table')+' ▾</button><button class="btn ghost" id="clearCart">Clear</button></div></div>'+
  '<div class="pos-grid"><section><div class="category-row">'+cats.map(c=>'<button class="category '+(c===state.waiterCategory?'active':'')+'" data-cat="'+esc(c)+'">'+esc(c)+'</button>').join('')+'</div><div class="menu-grid">'+filtered.map(menuCard).join('')+'</div></section>'+
  '<aside class="order-panel panel"><div class="panel-head"><div><span class="eyebrow">CURRENT ROUND</span><h3>'+(table?'Table '+table.number:'Select a table')+'</h3></div><span class="round-badge">R'+((table?.session?.round||0)+1)+'</span></div><div id="cartLines">'+renderCartLines()+'</div><textarea id="orderNotes" class="textarea" placeholder="Kitchen note · less kaaram, no onion, fire dessert later..."></textarea><button class="btn primary wide" id="fireOrder" '+(table&&state.cart.length?'':'disabled')+'>Fire round →</button></aside></div>'+
  '<section class="panel request-panel"><div class="panel-head"><div><span class="eyebrow">QR REQUESTS</span><h3>Customer rounds waiting</h3></div><span class="count-pill">'+state.requests.filter(r=>r.status==='PENDING').length+'</span></div>'+renderRequestRows(state.requests.filter(r=>r.status==='PENDING'))+'</section>';
  document.querySelectorAll('[data-cat]').forEach(b=>b.onclick=()=>{state.waiterCategory=b.dataset.cat;renderWaiter()});
  document.querySelectorAll('[data-add]').forEach(b=>b.onclick=()=>addCart(b.dataset.add));
  $('#tableSelect').onclick=()=>tablePicker();
  $('#clearCart').onclick=()=>{state.cart=[];renderWaiter()};
  $('#fireOrder').onclick=fireOrder;
  document.querySelectorAll('[data-req-action]').forEach(b=>b.onclick=()=>handleRequest(b.dataset.reqAction,b.dataset.req));
}
function menuCard(m){return '<article class="menu-card"><div class="dish-copy"><span class="dish-cat">'+esc(m.category)+'</span><h3>'+esc(m.name)+'</h3><p>'+esc(m.description)+'</p><div class="dish-meta">'+heat(m.heat)+' <b>'+money(m.price)+'</b></div></div><button class="add-btn" data-add="'+m.id+'">+</button></article>'}
function addCart(id){const m=state.menu.find(x=>x.id===id);if(!m)return;const line=state.cart.find(x=>x.menuId===id);if(line)line.qty++;else state.cart.push({menuId:id,qty:1});renderWaiter()}
function renderCartLines(){
  if(!state.cart.length)return '<div class="empty">No dishes in this round yet.<br><small>Choose a table, then tap the food.</small></div>';
  let total=0;
  const html=state.cart.map((l,i)=>{const m=state.menu.find(x=>x.id===l.menuId);const t=m.price*l.qty;total+=t;return '<div class="cart-line"><div><b>'+esc(m.name)+'</b><small>'+money(m.price)+' each</small></div><div class="qty"><button data-q="'+i+'" data-dir="-1">−</button><b>'+l.qty+'</b><button data-q="'+i+'" data-dir="1">+</button></div><strong>'+money(t)+'</strong></div>'}).join('');
  setTimeout(()=>document.querySelectorAll('[data-q]').forEach(b=>b.onclick=()=>{const i=Number(b.dataset.q);state.cart[i].qty+=Number(b.dataset.dir);if(state.cart[i].qty<=0)state.cart.splice(i,1);renderWaiter()}),0);
  return html+'<div class="cart-total"><span>Round total</span><b>'+money(total)+'</b></div>';
}
function tablePicker(){
  modal('Choose table','<div class="pick-grid">'+state.tables.map(t=>'<button class="pick-card '+t.status.toLowerCase()+'" data-pick="'+t.id+'"><b>T'+t.number+'</b><span>'+t.status.replace('_',' ')+'</span></button>').join('')+'</div>');
  document.querySelectorAll('[data-pick]').forEach(b=>b.onclick=()=>{state.selectedTable=b.dataset.pick;closeModal();renderWaiter()});
}
async function fireOrder(){
  if(!state.selectedTable)return toast('Choose a table first','error');
  if(!state.cart.length)return toast('Add dishes first','error');
  try{const d=await api('/api/orders',{method:'POST',body:JSON.stringify({tableId:state.selectedTable,items:state.cart,notes:$('#orderNotes').value,source:'WAITER'})});state.cart=[];await loadCore();renderWaiter();toast('Round '+d.order.round+' fired to kitchen');}catch(e){toast(e.message,'error')}
}
function renderRequestRows(reqs){
  if(!reqs.length)return '<div class="empty">No waiting customer requests.</div>';
  return '<div class="request-list">'+reqs.map(r=>'<div class="request-row"><div><span class="request-table">T'+state.tables.find(t=>t.id===r.tableId)?.number+'</span><b>'+esc(r.customerName)+'</b><small>'+r.items.map(i=>i.qty+'× '+esc(i.name)).join(' · ')+'</small><small>'+esc(r.notes||'No note')+'</small></div><div class="request-actions"><strong>'+money(r.total)+'</strong><button class="btn tiny" data-req-action="confirm" data-req="'+r.id+'">Confirm & fire</button><button class="btn tiny ghost" data-req-action="reject" data-req="'+r.id+'">Reject</button></div></div>').join('')+'</div>';
}
async function handleRequest(action,id){try{await api('/api/requests/'+id+'/'+action,{method:'POST'});await loadCore();renderView();toast(action==='confirm'?'Customer round fired':'Request rejected',action==='confirm'?'ok':'error')}catch(e){toast(e.message,'error')}}

function renderKitchen(){
  const lanes={NEW:[],COOKING:[],READY:[],SERVED:[]}; state.kitchen.forEach(k=>{if(lanes[k.status])lanes[k.status].push(k)});
  $('#view').innerHTML='<div class="page-head"><div><span class="eyebrow">BACK OF HOUSE</span><h1>Kitchen Display</h1><p>Every ticket stays grouped by table and round.</p></div><button class="btn primary" id="kRefresh">↻ Refresh</button></div>'+
  '<div class="kitchen-grid">'+['NEW','COOKING','READY'].map(s=>'<section class="k-lane"><div class="lane-head"><span>'+s+'</span><b>'+lanes[s].length+'</b></div>'+lanes[s].map(kotCard).join('')+(lanes[s].length?'':'<div class="lane-empty">Quiet here.</div>')+'</section>').join('')+'</div>';
  $('#kRefresh').onclick=async()=>{await loadCore();renderKitchen()};
  document.querySelectorAll('[data-kot]').forEach(b=>b.onclick=()=>updateKot(b.dataset.kot,b.dataset.next));
}
function kotCard(k){
  const t=state.tables.find(x=>x.id===k.tableId);
  const next={NEW:'COOKING',COOKING:'READY',READY:'SERVED'}[k.status];
  const age=Math.max(0,Math.round((Date.now()-new Date(k.createdAt))/60000));
  return '<article class="kot"><div class="kot-top"><span class="kot-no">#'+String(k.number).padStart(3,'0')+'</span><strong>T'+(t?.number||'?')+'</strong><span class="timer">'+age+' min</span></div><div class="kot-round">ROUND '+String(k.round).padStart(2,'0')+'</div><div class="kot-items">'+k.items.map(i=>'<div><b>'+i.qty+'×</b><span>'+esc(i.name)+'</span></div>').join('')+'</div>'+(k.notes?'<div class="kot-note">⌁ '+esc(k.notes)+'</div>':'')+'<button class="kot-action" data-kot="'+k.id+'" data-next="'+next+'">'+(next==='COOKING'?'Start cooking →':next==='READY'?'Mark ready →':'Mark served ✓')+'</button></article>';
}
async function updateKot(id,status){try{await api('/api/kitchen/'+id+'/status',{method:'POST',body:JSON.stringify({status})});await loadCore();renderKitchen();toast('Kitchen updated')}catch(e){toast(e.message,'error')}}

async function loadBilling(id){state.billing=await api('/api/billing/'+id)}
function renderBilling(){
  const candidates=state.tables.filter(t=>t.session||t.status==='BILL_REQUESTED');
  $('#view').innerHTML='<div class="page-head"><div><span class="eyebrow">CASH DESK</span><h1>Billing</h1><p>Close cleanly. Every payment resets the table only when the balance reaches zero.</p></div></div>'+
  '<div class="billing-grid"><section class="panel"><div class="panel-head"><div><span class="eyebrow">OPEN SESSIONS</span><h3>Select a table</h3></div></div><div class="bill-table-list">'+(candidates.length?candidates.map(t=>'<button class="bill-table '+(t.id===state.selectedTable?'selected':'')+'" data-bt="'+t.id+'"><span>T'+t.number+'</span><small>'+t.status.replace('_',' ')+'</small><b>'+money(t.due||0)+'</b></button>').join(''):'<div class="empty">No open sessions.</div>')+'</div></section><section class="panel invoice" id="invoice"><div class="empty">Select a table to open the invoice.</div></section></div>';
  document.querySelectorAll('[data-bt]').forEach(b=>b.onclick=async()=>{state.selectedTable=b.dataset.bt;await loadBilling(state.selectedTable);renderBilling()});
  if(state.billing) renderInvoice();
}
function renderInvoice(){
  const b=state.billing;
  $('#invoice').innerHTML='<div class="invoice-head"><div><span class="eyebrow">TABLE '+b.table.number+'</span><h2>Guest bill</h2></div><span class="status-chip '+b.table.status.toLowerCase()+'">'+b.table.status.replace('_',' ')+'</span></div>'+
  '<div class="invoice-items">'+b.orders.map(o=>'<div class="invoice-round"><div><b>Round '+o.round+'</b><small>'+new Date(o.createdAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})+'</small></div><div>'+o.items.map(i=>'<div class="invoice-line"><span>'+i.qty+' × '+esc(i.name)+'</span><b>'+money(i.total)+'</b></div>').join('')+'</div></div>').join('')+'</div>'+
  '<div class="totals"><div><span>Subtotal</span><b>'+money(b.subtotal)+'</b></div><div><span>Tax 5%</span><b>'+money(b.tax)+'</b></div><div class="grand"><span>Total</span><b>'+money(b.total)+'</b></div><div><span>Paid</span><b>'+money(b.paid)+'</b></div><div class="due"><span>Due</span><b>'+money(b.due)+'</b></div></div>'+
  '<button class="btn primary wide" id="payNow" '+(b.due>0?'':'disabled')+'>Take payment · '+money(b.due)+'</button>';
  $('#payNow').onclick=()=>paymentModal(b);
}
function paymentModal(b){
  modal('Take payment','<div class="pay-summary"><span>Table '+b.table.number+' · due</span><strong>'+money(b.due)+'</strong></div><div class="method-grid">'+['CASH','UPI','CARD'].map(m=>'<button class="method" data-method="'+m+'">'+m+'</button>').join('')+'</div><label class="field-label">Amount<input id="payAmount" class="input" value="'+b.due+'"></label><label class="field-label">Reference (optional)<input id="payRef" class="input" placeholder="UPI / receipt no."></label><button id="confirmPay" class="btn primary wide">Confirm payment</button>');
  let method='CASH';document.querySelectorAll('[data-method]').forEach(b=>b.onclick=()=>{method=b.dataset.method;document.querySelectorAll('[data-method]').forEach(x=>x.classList.toggle('active',x===b))});
  document.querySelector('[data-method="CASH"]').click();
  $('#confirmPay').onclick=async()=>{try{await api('/api/billing/pay',{method:'POST',body:JSON.stringify({tableId:b.table.id,amount:Number($('#payAmount').value),method,reference:$('#payRef').value})});closeModal();state.selectedTable=null;state.billing=null;await loadCore();renderBilling();toast('Payment posted · table reset')}catch(e){toast(e.message,'error')}};
}

function renderMenu(){
  const manageable=can('ADMIN','MANAGER');
  $('#view').innerHTML='<div class="page-head"><div><span class="eyebrow">CONTROL ROOM</span><h1>Menu</h1><p>Availability changes flow straight into customer QR ordering.</p></div>'+(manageable?'<button class="btn primary" id="newDish">+ Add dish</button>':'')+'</div>'+
  '<div class="menu-admin panel"><table class="data-table"><thead><tr><th>Dish</th><th>Category</th><th>Heat</th><th>Price</th><th>Status</th><th></th></tr></thead><tbody>'+state.menu.map(m=>'<tr><td><b>'+esc(m.name)+'</b><small>'+esc(m.description)+'</small></td><td>'+esc(m.category)+'</td><td>'+heat(m.heat)+'</td><td>'+money(m.price)+'</td><td><span class="availability '+(m.available?'on':'off')+'">'+(m.available?'AVAILABLE':'OFF')+'</span></td><td>'+(manageable?'<button class="icon-btn edit-menu" data-mid="'+m.id+'">✎</button>':'')+'</td></tr>').join('')+'</tbody></table></div>';
  if(manageable){$('#newDish').onclick=()=>dishModal();document.querySelectorAll('.edit-menu').forEach(b=>b.onclick=()=>dishModal(state.menu.find(x=>x.id===b.dataset.mid)));}
}
function dishModal(item){
  item=item||{name:'',category:'Dosa',description:'',price:0,heat:1,available:true};
  modal(item.id?'Edit dish':'Add dish','<div class="form-grid"><label>Name<input id="dmName" class="input" value="'+esc(item.name)+'"></label><label>Category<input id="dmCat" class="input" value="'+esc(item.category)+'"></label><label>Price<input id="dmPrice" type="number" class="input" value="'+item.price+'"></label><label>Heat 1–5<input id="dmHeat" type="number" min="1" max="5" class="input" value="'+item.heat+'"></label><label class="span2">Description<textarea id="dmDesc" class="textarea">'+esc(item.description)+'</textarea></label><label class="check span2"><input id="dmAvail" type="checkbox" '+(item.available?'checked':'')+'> Available for ordering</label></div><button id="saveDish" class="btn primary wide">Save dish</button>');
  $('#saveDish').onclick=async()=>{try{const body={name:$('#dmName').value,category:$('#dmCat').value,price:Number($('#dmPrice').value),heat:Number($('#dmHeat').value),description:$('#dmDesc').value,available:$('#dmAvail').checked};if(item.id)await api('/api/menu/'+item.id,{method:'PUT',body:JSON.stringify(body)});else await api('/api/menu',{method:'POST',body:JSON.stringify(body)});closeModal();await loadCore();renderMenu();toast('Menu saved')}catch(e){toast(e.message,'error')}};
}

function renderStaff(){
  const manage=can('ADMIN','MANAGER');
  $('#view').innerHTML='<div class="page-head"><div><span class="eyebrow">PEOPLE</span><h1>Staff</h1><p>Simple roles for the floor, kitchen and cash desk.</p></div>'+(manage?'<button class="btn primary" id="newStaff">+ Add staff</button>':'')+'</div><div class="staff-grid">'+(state.staff||[]).map(s=>'<article class="staff-card"><div class="avatar">'+esc(s.name.slice(0,1))+'</div><div><b>'+esc(s.name)+'</b><span>@'+esc(s.username)+'</span><small>'+roleLabel(s.role)+'</small></div><span class="availability '+(s.active?'on':'off')+'">'+(s.active?'ACTIVE':'OFF')+'</span></article>').join('')+'</div>';
  api('/api/staff').then(d=>{state.staff=d;document.querySelector('.staff-grid').innerHTML=d.map(s=>'<article class="staff-card"><div class="avatar">'+esc(s.name.slice(0,1))+'</div><div><b>'+esc(s.name)+'</b><span>@'+esc(s.username)+'</span><small>'+roleLabel(s.role)+'</small></div><span class="availability '+(s.active?'on':'off')+'">'+(s.active?'ACTIVE':'OFF')+'</span></article>').join('')});
  if(manage)$('#newStaff').onclick=staffModal;
}
function staffModal(){
  modal('Add staff','<div class="form-grid"><label>Name<input id="stName" class="input"></label><label>Username<input id="stUser" class="input"></label><label>Password<input id="stPass" class="input" type="password"></label><label>Role<select id="stRole" class="input"><option>WAITER</option><option>KITCHEN</option><option>BILLING</option><option>MANAGER</option></select></label></div><button id="saveStaff" class="btn primary wide">Create account</button>');
  $('#saveStaff').onclick=async()=>{try{await api('/api/staff',{method:'POST',body:JSON.stringify({name:$('#stName').value,username:$('#stUser').value,password:$('#stPass').value,role:$('#stRole').value})});closeModal();renderStaff();toast('Staff account created')}catch(e){toast(e.message,'error')}};
}
async function renderReports(){
  $('#view').innerHTML='<div class="page-head"><div><span class="eyebrow">NUMBERS</span><h1>Reports</h1><p>Lightweight operational reporting from the same local data store.</p></div><button class="btn primary" id="rRefresh">↻ Refresh</button></div><div id="reportBody" class="panel"><div class="empty">Loading report…</div></div>';
  try{await loadReports();const r=state.reports;$('#reportBody').innerHTML='<div class="report-top">'+stat('Revenue',money(r.revenue),'all recorded payments','rupee')+stat('Orders',r.orders,'orders in the database','orders')+stat('Closed',r.closedSessions,'completed sessions','tables')+'</div><div class="report-grid"><div><h3>Best sellers</h3>'+r.bestSellers.map(x=>'<div class="bar-row"><span>'+esc(x.name)+'</span><b>'+x.qty+'</b><i style="width:'+Math.min(100,x.qty*8)+'%"></i></div>').join('')+'</div><div><h3>Recent activity</h3><div class="activity-list">'+r.activity.map(a=>'<div><b>'+esc(a.action)+'</b><span>'+esc(a.detail)+'</span><small>'+new Date(a.at).toLocaleString()+'</small></div>').join('')+'</div></div></div>'}catch(e){$('#reportBody').innerHTML='<div class="empty">'+esc(e.message)+'</div>'}
  $('#rRefresh').onclick=renderReports;
}

$('#loginForm').addEventListener('submit',login);
$('#logout').onclick=logout;
document.querySelectorAll('.nav').forEach(b=>b.onclick=()=>goto(b.dataset.view));
$('#globalTable').onclick=()=>goto('tables');
boot().catch(console.error);
