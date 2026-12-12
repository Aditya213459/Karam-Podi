const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

fs.mkdirSync(DATA_DIR, { recursive: true });

function uid(prefix) {
  return prefix + '_' + crypto.randomBytes(5).toString('hex');
}
function now() { return new Date().toISOString(); }
function money(n) { return Math.round(Number(n) * 100) / 100; }

const menuSeed = [
  ['Tiffin','Idli','Steamed rice cakes with chutney and sambar',70,1],
  ['Tiffin','Vada','Crisp urad dal vada with sambar',80,2],
  ['Tiffin','Ghee Podi Idli','Idli tossed in ghee and house kaaram podi',110,4],
  ['Dosa','Plain Dosa','Crisp rice-lentil crepe with chutneys',95,2],
  ['Dosa','Masala Dosa','Crisp dosa with potato masala',120,2],
  ['Dosa','Ghee Kaaram Dosa','Ghee dosa with signature house podi',145,4],
  ['Dosa','Mysore Masala Dosa','Spiced chutney spread, potato masala',150,4],
  ['Dosa','Paneer Podi Dosa','Paneer, onions and house podi',165,3],
  ['Meals','South Indian Meals','Rice, sambar, rasam, vegetables, curd and more',190,1],
  ['Meals','Mini Meals','A compact South Indian thali',145,1],
  ['Rice','Ghee Rice','Fragrant rice finished with ghee',130,1],
  ['Rice','Sambar Rice','Comfort bowl with house sambar',125,2],
  ['Rice','Curd Rice','Tempered curd rice with pomegranate',115,1],
  ['Snacks','Bajji Platter','Seasonal vegetable bajji with chutney',110,2],
  ['Snacks','Podi Potato','Crisp potatoes with house podi',120,3],
  ['Snacks','Punugulu','Crisp fermented batter bites',95,2],
  ['Beverages','Filter Coffee','South Indian filter coffee',55,1],
  ['Beverages','Masala Chaas','Chilled spiced buttermilk',60,1],
  ['Beverages','Lime Soda','Fresh lime, soda and a pinch of salt',65,1],
  ['Beverages','Mango Lassi','Thick mango yogurt drink',90,1],
  ['Desserts','Gulab Jamun','Warm jamun with saffron syrup',85,1],
  ['Desserts','Kesari Bath','Semolina sweet with ghee and nuts',80,1]
];

function seedDB() {
  const menu = menuSeed.map(function(x, i) {
    return { id:'M'+String(i+1).padStart(3,'0'), category:x[0], name:x[1], description:x[2], price:x[3], heat:x[4], available:true };
  });
  const tables = Array.from({length:12}, function(_, i) {
    const n = i + 1;
    return { id:'T'+String(n).padStart(2,'0'), number:n, seats:n <= 4 ? 4 : (n <= 8 ? 6 : 8), status:'AVAILABLE', qrToken:uid('qr') };
  });
  return {
    meta:{version:2, createdAt:now()},
    users:[
      {id:'U1', username:'admin', password:'admin123', name:'Owner', role:'ADMIN', active:true},
      {id:'U2', username:'manager', password:'manager123', name:'Manager', role:'MANAGER', active:true},
      {id:'U3', username:'waiter', password:'waiter123', name:'Floor Team', role:'WAITER', active:true},
      {id:'U4', username:'kitchen', password:'kitchen123', name:'Kitchen', role:'KITCHEN', active:true},
      {id:'U5', username:'billing', password:'billing123', name:'Cashier', role:'BILLING', active:true}
    ],
    menu:menu,
    tables:tables,
    sessions:[],
    orders:[],
    kots:[],
    requests:[],
    payments:[],
    audit:[]
  };
}
function loadDB() {
  try {
    if (!fs.existsSync(DB_FILE)) {
      const fresh = seedDB();
      fs.writeFileSync(DB_FILE, JSON.stringify(fresh, null, 2));
      return fresh;
    }
    return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch (e) {
    const fresh = seedDB();
    fs.writeFileSync(DB_FILE, JSON.stringify(fresh, null, 2));
    return fresh;
  }
}
let db = loadDB();
function saveDB() {
  fs.writeFileSync(DB_FILE + '.tmp', JSON.stringify(db, null, 2));
  fs.renameSync(DB_FILE + '.tmp', DB_FILE);
}

const tokens = new Map();
const sseClients = new Set();

function broadcast(type, payload) {
  const data = 'event: ' + type + '\ndata: ' + JSON.stringify(payload || {}) + '\n\n';
  sseClients.forEach(function(res) { try { res.write(data); } catch (_) {} });
}
function audit(action, actor, detail) {
  db.audit.unshift({id:uid('a'), action:action, actor:actor || 'system', detail:detail || '', at:now()});
  db.audit = db.audit.slice(0, 500);
}
function send(res, status, data, headers) {
  const body = JSON.stringify(data);
  res.writeHead(status, Object.assign({'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}, headers || {}));
  res.end(body);
}
function ok(res, data) { send(res, 200, {ok:true, data:data}); }
function fail(res, status, code, message) { send(res, status, {ok:false, error:{code:code, message:message}}); }

function parseJson(req) {
  return new Promise(function(resolve, reject) {
    let raw = '';
    req.on('data', function(chunk) {
      raw += chunk;
      if (raw.length > 2e6) reject(new Error('Request too large'));
    });
    req.on('end', function() {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (_) { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}
function auth(req) {
  const h = req.headers.authorization || '';
  if (!h.startsWith('Bearer ')) return null;
  return tokens.get(h.slice(7)) || null;
}
function requireUser(req, res, roles) {
  const user = auth(req);
  if (!user) { fail(res, 401, 'AUTH_REQUIRED', 'Staff login required'); return null; }
  if (roles && roles.length && !roles.includes(user.role)) {
    fail(res, 403, 'FORBIDDEN', 'You do not have access to this area');
    return null;
  }
  return user;
}
function tableById(id) { return db.tables.find(function(t){ return t.id === id; }); }
function sessionForTable(tableId) {
  return db.sessions.find(function(s){ return s.tableId === tableId && s.status === 'OPEN'; }) || null;
}
function ensureSession(tableId, actor) {
  let s = sessionForTable(tableId);
  if (!s) {
    s = {id:uid('s'), tableId:tableId, status:'OPEN', openedAt:now(), round:0, subtotal:0};
    db.sessions.push(s);
    const t = tableById(tableId); if (t) t.status = 'OCCUPIED';
    audit('OPEN_SESSION', actor, tableId);
  }
  return s;
}
function orderTotals(items) {
  const normalized = [];
  let total = 0;
  (items || []).forEach(function(line) {
    const m = db.menu.find(function(x){ return x.id === line.menuId && x.available; });
    const qty = Math.max(1, Math.min(99, Number(line.qty) || 0));
    if (!m || !qty) return;
    const lineTotal = money(m.price * qty);
    normalized.push({menuId:m.id, name:m.name, qty:qty, price:m.price, total:lineTotal});
    total += lineTotal;
  });
  return {items:normalized, total:money(total)};
}
function newOrder(tableId, items, notes, source, actor) {
  const t = tableById(tableId);
  if (!t) throw new Error('Table not found');
  const session = ensureSession(tableId, actor);
  const calc = orderTotals(items);
  if (!calc.items.length) throw new Error('No valid menu items');
  session.round += 1;
  session.subtotal = money((session.subtotal || 0) + calc.total);
  const order = {
    id:uid('ord'), tableId:tableId, sessionId:session.id, round:session.round,
    source:source || 'WAITER', items:calc.items, notes:String(notes || '').slice(0,500),
    status:'CONFIRMED', paid:false, createdAt:now(), createdBy:actor || 'system'
  };
  db.orders.push(order);
  const kot = {
    id:uid('kot'), number:db.kots.length + 1, orderId:order.id, tableId:tableId,
    round:order.round, items:order.items, notes:order.notes, status:'NEW', createdAt:now(), updatedAt:now()
  };
  db.kots.push(kot);
  audit('CREATE_ORDER', actor, order.id + ' / ' + tableId + ' / round ' + order.round);
  saveDB();
  broadcast('order', {orderId:order.id, tableId:tableId, round:order.round});
  broadcast('kitchen', {kotId:kot.id, status:kot.status});
  return {order:order, kot:kot, session:session};
}

function dashboard() {
  const activeTables = db.tables.filter(function(t){ return t.status !== 'AVAILABLE'; }).length;
  const openOrders = db.orders.filter(function(o){ return !o.paid; }).length;
  const pendingKots = db.kots.filter(function(k){ return k.status === 'NEW' || k.status === 'COOKING'; }).length;
  const pendingRequests = db.requests.filter(function(r){ return r.status === 'PENDING'; }).length;
  const today = new Date().toISOString().slice(0,10);
  const revenue = db.payments.filter(function(p){ return p.at.slice(0,10) === today; }).reduce(function(a,p){ return a + p.amount; }, 0);
  return {activeTables:activeTables, openOrders:openOrders, pendingKots:pendingKots, pendingRequests:pendingRequests, revenue:money(revenue)};
}
function billingFor(tableId) {
  const s = sessionForTable(tableId);
  if (!s) return {table:tableById(tableId), session:null, orders:[], subtotal:0, tax:0, total:0, paid:0};
  const orders = db.orders.filter(function(o){ return o.sessionId === s.id; });
  const subtotal = money(orders.reduce(function(a,o){ return a + o.items.reduce(function(x,i){ return x + i.total; },0); },0));
  const paid = money(db.payments.filter(function(p){ return p.sessionId === s.id; }).reduce(function(a,p){ return a+p.amount; },0));
  const tax = money(subtotal * 0.05);
  const total = money(subtotal + tax);
  return {table:tableById(tableId), session:s, orders:orders, subtotal:subtotal, tax:tax, total:total, paid:paid, due:money(Math.max(0,total-paid))};
}
function sanitizeUser(u) { return {id:u.id, username:u.username, name:u.name, role:u.role, active:u.active}; }

function handleApi(req, res, url) {
  if (url.pathname === '/api/health' && req.method === 'GET') {
    return ok(res, {status:'ok', service:'kaaram-podi-pos', time:now(), dbVersion:db.meta.version});
  }

  if (url.pathname === '/api/login' && req.method === 'POST') {
    return parseJson(req).then(function(body) {
      const u = db.users.find(function(x){ return x.username === body.username && x.password === body.password && x.active; });
      if (!u) return fail(res, 401, 'INVALID_LOGIN', 'Invalid username or password');
      const token = crypto.randomBytes(24).toString('hex');
      tokens.set(token, sanitizeUser(u));
      ok(res, {token:token, user:sanitizeUser(u)});
    }).catch(function(e){ fail(res, 400, 'BAD_REQUEST', e.message); });
  }

  if (url.pathname === '/api/customer/menu' && req.method === 'GET') {
    return ok(res, {menu:db.menu.filter(function(x){return x.available;}), tables:db.tables.map(function(t){return {id:t.id,number:t.number,qrToken:t.qrToken,status:t.status};})});
  }
  if (url.pathname === '/api/customer/request' && req.method === 'POST') {
    return parseJson(req).then(function(body) {
      const t = db.tables.find(function(x){ return x.id === body.tableId && x.qrToken === body.token; });
      if (!t) return fail(res, 400, 'INVALID_TABLE', 'Invalid table QR');
      const calc = orderTotals(body.items);
      if (!calc.items.length) return fail(res, 400, 'EMPTY_ORDER', 'Add at least one available dish');
      ensureSession(t.id, 'customer-qr');
      const r = {id:uid('req'), tableId:t.id, customerName:String(body.customerName || 'Table guest').slice(0,80), items:calc.items, notes:String(body.notes || '').slice(0,300), total:calc.total, status:'PENDING', createdAt:now()};
      db.requests.unshift(r); saveDB(); broadcast('request', {requestId:r.id, tableId:t.id});
      ok(res, {requestId:r.id, status:r.status, total:r.total});
    }).catch(function(e){ fail(res, 400, 'BAD_REQUEST', e.message); });
  }

  const user = requireUser(req, res);
  if (!user) return;

  if (url.pathname === '/api/me' && req.method === 'GET') return ok(res, {user:user});
  if (url.pathname === '/api/dashboard' && req.method === 'GET') return ok(res, dashboard());
  if (url.pathname === '/api/events' && req.method === 'GET') {
    const qToken = url.searchParams.get('token');
    if (qToken && tokens.has(qToken)) {
      req.headers.authorization = 'Bearer ' + qToken;
    }
    const eventUser = auth(req);
    if (!eventUser) return fail(res, 401, 'AUTH_REQUIRED', 'Live connection requires login');
    res.writeHead(200, {'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache','Connection':'keep-alive','Access-Control-Allow-Origin':'*'});
    res.write('event: ready\\ndata: {}\\n\\n');
    sseClients.add(res);
    req.on('close', function(){ sseClients.delete(res); });
    return;
  }

  if (url.pathname === '/api/tables' && req.method === 'GET') {
    return ok(res, db.tables.map(function(t){
      const s = sessionForTable(t.id);
      const b = billingFor(t.id);
      return Object.assign({}, t, {session:s, due:b.due || 0});
    }));
  }
  const tableOpen = url.pathname.match(/^\/api\/tables\/([^/]+)\/open$/);
  if (tableOpen && req.method === 'POST') {
    const t = tableById(tableOpen[1]); if (!t) return fail(res,404,'NOT_FOUND','Table not found');
    ensureSession(t.id, user.username); saveDB(); broadcast('table',{tableId:t.id,status:t.status}); return ok(res,{table:t,session:sessionForTable(t.id)});
  }
  const tableBill = url.pathname.match(/^\/api\/tables\/([^/]+)\/bill$/);
  if (tableBill && req.method === 'POST') {
    const t = tableById(tableBill[1]); if (!t) return fail(res,404,'NOT_FOUND','Table not found');
    if (!sessionForTable(t.id)) return fail(res,400,'NO_SESSION','Table has no open session');
    t.status = 'BILL_REQUESTED'; saveDB(); broadcast('table',{tableId:t.id,status:t.status}); return ok(res,{table:t,billing:billingFor(t.id)});
  }

  if (url.pathname === '/api/orders' && req.method === 'POST') {
    if (!['ADMIN','MANAGER','WAITER','BILLING'].includes(user.role)) return fail(res,403,'FORBIDDEN','Order creation is restricted');
    return parseJson(req).then(function(body) {
      const result = newOrder(body.tableId, body.items, body.notes, body.source || 'WAITER', user.username);
      ok(res, result);
    }).catch(function(e){ fail(res,400,'ORDER_FAILED',e.message); });
  }

  if (url.pathname === '/api/requests' && req.method === 'GET') {
    return ok(res, db.requests.slice(0,100));
  }
  const requestAction = url.pathname.match(/^\/api\/requests\/([^/]+)\/(confirm|reject)$/);
  if (requestAction && req.method === 'POST') {
    if (!['ADMIN','MANAGER','WAITER'].includes(user.role)) return fail(res,403,'FORBIDDEN','Only floor staff can approve requests');
    const r = db.requests.find(function(x){return x.id===requestAction[1]});
    if (!r) return fail(res,404,'NOT_FOUND','Request not found');
    if (r.status !== 'PENDING') return fail(res,400,'ALREADY_HANDLED','Request is already handled');
    if (requestAction[2] === 'reject') {
      r.status='REJECTED'; r.handledAt=now(); r.handledBy=user.username; saveDB(); broadcast('request',{requestId:r.id,status:r.status}); return ok(res,{request:r});
    }
    const result = newOrder(r.tableId, r.items.map(function(i){return {menuId:i.menuId,qty:i.qty};}), r.notes, 'QR_APPROVED', user.username);
    r.status='APPROVED'; r.handledAt=now(); r.handledBy=user.username; r.orderId=result.order.id; saveDB();
    broadcast('request',{requestId:r.id,status:r.status}); return ok(res,{request:r,order:result.order,kot:result.kot});
  }

  if (url.pathname === '/api/kitchen' && req.method === 'GET') {
    return ok(res, db.kots.slice().sort(function(a,b){return new Date(a.createdAt)-new Date(b.createdAt);}).slice(-100));
  }
  const kitchenAction = url.pathname.match(/^\/api\/kitchen\/([^/]+)\/status$/);
  if (kitchenAction && req.method === 'POST') {
    if (!['ADMIN','MANAGER','KITCHEN','WAITER'].includes(user.role)) return fail(res,403,'FORBIDDEN','Not allowed');
    return parseJson(req).then(function(body) {
      const k = db.kots.find(function(x){return x.id===kitchenAction[1]});
      if (!k) return fail(res,404,'NOT_FOUND','KOT not found');
      const allowed = ['NEW','COOKING','READY','SERVED','VOID'];
      if (!allowed.includes(body.status)) return fail(res,400,'BAD_STATUS','Unknown kitchen status');
      k.status=body.status; k.updatedAt=now();
      const o=db.orders.find(function(x){return x.id===k.orderId}); if(o) o.kitchenStatus=k.status;
      const t=tableById(k.tableId); if(t && k.status==='READY') t.status='READY';
      if(t && k.status==='SERVED' && t.status==='READY') t.status='OCCUPIED';
      saveDB(); audit('KITCHEN_STATUS',user.username,k.id+' -> '+k.status); broadcast('kitchen',{kotId:k.id,status:k.status}); broadcast('table',{tableId:k.tableId,status:t?t.status:null});
      ok(res,{kot:k});
    }).catch(function(e){fail(res,400,'BAD_REQUEST',e.message);});
  }

  const bill = url.pathname.match(/^\/api\/billing\/([^/]+)$/);
  if (bill && req.method === 'GET') return ok(res, billingFor(bill[1]));
  if (url.pathname === '/api/billing/pay' && req.method === 'POST') {
    if (!['ADMIN','MANAGER','BILLING','WAITER'].includes(user.role)) return fail(res,403,'FORBIDDEN','Billing access required');
    return parseJson(req).then(function(body) {
      const table = tableById(body.tableId); if(!table) return fail(res,404,'NOT_FOUND','Table not found');
      const b=billingFor(body.tableId); if(!b.session || b.due <= 0) return fail(res,400,'NOTHING_DUE','Nothing is due');
      const amount = money(Number(body.amount || b.due));
      if (amount <= 0 || amount > b.due) return fail(res,400,'INVALID_AMOUNT','Payment amount is invalid');
      const p={id:uid('pay'),sessionId:b.session.id,tableId:body.tableId,amount:amount,method:String(body.method||'CASH').toUpperCase(),reference:String(body.reference||'').slice(0,100),at:now(),by:user.username};
      db.payments.push(p);
      if (amount >= b.due) {
        b.session.status='CLOSED'; b.session.closedAt=now();
        db.orders.filter(function(o){return o.sessionId===b.session.id;}).forEach(function(o){o.paid=true;o.status='CLOSED';});
        table.status='AVAILABLE';
      } else {
        table.status='BILL_REQUESTED';
      }
      saveDB(); audit('PAYMENT',user.username,p.id+' ₹'+p.amount+' '+p.method); broadcast('payment',p); broadcast('table',{tableId:table.id,status:table.status});
      ok(res,{payment:p,closed:table.status==='AVAILABLE',billing:billingFor(table.id)});
    }).catch(function(e){fail(res,400,'PAYMENT_FAILED',e.message);});
  }

  if (url.pathname === '/api/menu' && req.method === 'GET') return ok(res, db.menu);
  if (url.pathname === '/api/menu' && req.method === 'POST') {
    if (!['ADMIN','MANAGER'].includes(user.role)) return fail(res,403,'FORBIDDEN','Menu control restricted');
    return parseJson(req).then(function(body){
      if(!body.name || !body.category) return fail(res,400,'INVALID_MENU','Name and category required');
      const item={id:uid('M'),name:String(body.name).slice(0,100),category:String(body.category).slice(0,50),description:String(body.description||'').slice(0,200),price:money(body.price),heat:Number(body.heat||1),available:body.available!==false};
      db.menu.push(item); saveDB(); broadcast('menu',item); ok(res,{item:item});
    }).catch(function(e){fail(res,400,'BAD_REQUEST',e.message);});
  }
  const menuItem = url.pathname.match(/^\/api\/menu\/([^/]+)$/);
  if (menuItem && req.method === 'PUT') {
    if (!['ADMIN','MANAGER'].includes(user.role)) return fail(res,403,'FORBIDDEN','Menu control restricted');
    return parseJson(req).then(function(body){
      const item=db.menu.find(function(x){return x.id===menuItem[1]}); if(!item) return fail(res,404,'NOT_FOUND','Menu item not found');
      ['name','category','description','price','heat','available'].forEach(function(k){if(body[k]!==undefined)item[k]=k==='price'?money(body[k]):body[k];});
      saveDB(); broadcast('menu',item); ok(res,{item:item});
    }).catch(function(e){fail(res,400,'BAD_REQUEST',e.message);});
  }

  if (url.pathname === '/api/staff' && req.method === 'GET') return ok(res, db.users.map(sanitizeUser));
  if (url.pathname === '/api/staff' && req.method === 'POST') {
    if (!['ADMIN','MANAGER'].includes(user.role)) return fail(res,403,'FORBIDDEN','Staff control restricted');
    return parseJson(req).then(function(body){
      if(!body.username || !body.password || !body.name || !body.role) return fail(res,400,'INVALID_STAFF','Required fields missing');
      if(db.users.some(function(x){return x.username===body.username})) return fail(res,409,'DUPLICATE_USER','Username already exists');
      const s={id:uid('U'),username:String(body.username).trim(),password:String(body.password),name:String(body.name).slice(0,80),role:String(body.role).toUpperCase(),active:true};
      db.users.push(s); saveDB(); ok(res,{user:sanitizeUser(s)});
    }).catch(function(e){fail(res,400,'BAD_REQUEST',e.message);});
  }

  if (url.pathname === '/api/reports' && req.method === 'GET') {
    const revenue=db.payments.reduce(function(a,p){return a+p.amount;},0);
    const top={};
    db.orders.forEach(function(o){o.items.forEach(function(i){top[i.name]=(top[i.name]||0)+i.qty;});});
    const best=Object.keys(top).sort(function(a,b){return top[b]-top[a];}).slice(0,8).map(function(name){return {name:name,qty:top[name]};});
    return ok(res,{revenue:money(revenue),orders:db.orders.length,closedSessions:db.sessions.filter(function(s){return s.status==='CLOSED';}).length,bestSellers:best,activity:db.audit.slice(0,20)});
  }

  fail(res,404,'NOT_FOUND','API route not found');
}

function serveStatic(req, res, url) {
  let pathname = url.pathname;
  if (pathname === '/') pathname = '/index.html';
  if (pathname === '/customer') pathname = '/customer.html';
  const safe = path.normalize(pathname).replace(/^(\.\.[/\\\\])+/, '');
  const file = path.join(PUBLIC, safe);
  if (!file.startsWith(PUBLIC)) return fail(res,403,'FORBIDDEN','Forbidden');
  fs.readFile(file, function(err, data) {
    if (err) return fail(res,404,'NOT_FOUND','Page not found');
    const ext=path.extname(file);
    const types={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8'};
    res.writeHead(200,{'Content-Type':types[ext]||'text/plain; charset=utf-8','Cache-Control':'no-store'});
    res.end(data);
  });
}

const server=http.createServer(function(req,res){
  const url=new URL(req.url,'http://localhost');
  try {
    if(url.pathname.startsWith('/api/')) return handleApi(req,res,url);
    if(req.method !== 'GET') return fail(res,405,'METHOD_NOT_ALLOWED','Method not allowed');
    return serveStatic(req,res,url);
  } catch(e) {
    console.error(e);
    fail(res,500,'SERVER_ERROR','Unexpected server error');
  }
});
server.listen(PORT,'0.0.0.0',function(){ console.log('Kaaram Podi POS running on http://localhost:'+PORT); });
