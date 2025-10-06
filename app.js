/* ========= CONFIG =========
 * ตั้งค่า Google Sheet ของคุณ
 */
const SHEET_ID   = "1LLDoUrvE3J3JOLZtUqKVr9fj1LutYlEa-0Yz2bs5oH0";
const SHEET_NAME = "ข้อมูล";
/* ========================= */

const STATE = {
  cache: [],
  viewItems: [],
  timerId: null,
  refreshId: null,
  lastFetchAt: 0,
  weekdayFilter: loadWeekdayPref() || "วันนี้",
};

// ----- Utilities: Time (Asia/Bangkok = UTC+7) -----
function nowBangkok() {
  const now = new Date();
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  return new Date(utc + 7 * 3600000);
}
function toBuddhistThaiDateString(d){
  const dayNames = ["อาทิตย์","จันทร์","อังคาร","พุธ","พฤหัสบดี","ศุกร์","เสาร์"];
  const monthNames = ["มกราคม","กุมภาพันธ์","มีนาคม","เมษายน","พฤษภาคม","มิถุนายน","กรกฎาคม","สิงหาคม","กันยายน","ตุลาคม","พฤศจิกายน","ธันวาคม"];
  const wd = dayNames[d.getDay()];
  const dd = d.getDate();
  const mm = monthNames[d.getMonth()];
  const yyyy = d.getFullYear() + 543;
  return `วัน${wd}ที่ ${dd} ${mm} ${yyyy}`;
}
function parseBangkokDateTime(dateISO, hhmm){
  const [y, m, d] = dateISO.split("-").map(Number);
  const [H, M] = hhmm.split(":").map(Number);
  // เก็บเป็น UTC เทียบเท่าเวลา BKK → ใช้เทียบกับ nowBangkok() ได้ตรง
  return new Date(Date.UTC(y, m-1, d, H-7, M));
}
function minutesDiff(a, b){ return Math.round((a.getTime() - b.getTime()) / 60000); }
function hhmmRange(item){ return `${item.start_time}–${item.end_time}`; }
function saveWeekdayPref(w){ try{ localStorage.setItem("weekday_th_pref", w);}catch{} }
function loadWeekdayPref(){ try{ return localStorage.getItem("weekday_th_pref"); }catch{ return null; }}

// ----- Fetch Google Sheet (gviz JSON) -----
async function fetchSheetData(SHEET_ID, SHEET_NAME){
  const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(SHEET_ID)}/gviz/tq?tqx=out:json&sheet=${encodeURIComponent(SHEET_NAME)}&range=A2:J`;
  const res = await fetch(url, { cache: "no-store" });
  if(!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();

  // ตัด gviz JSONP wrapper
  const json = JSON.parse(text.replace(/^[^{]+/, "").replace(/;?\s*$/, ""));
  const rows = (json.table.rows || []).map(r => r.c);

  const items = [];
  for(const r of rows){
    if(!r) continue;
    const obj = {
      date:        (r[0]?.v ?? "").toString().trim(),
      weekday_th:  (r[1]?.v ?? "").toString().trim(),
      period:      Number(r[2]?.v ?? NaN),
      subject_name:(r[3]?.v ?? "").toString().trim(),
      subject_code:(r[4]?.v ?? "").toString().trim(),
      teacher:     (r[5]?.v ?? "").toString().trim(),
      room:        (r[6]?.v ?? "").toString().trim(),
      start_time:  (r[7]?.v ?? "").toString().trim(),
      end_time:    (r[8]?.v ?? "").toString().trim(),
      note:        (r[9]?.v ?? "").toString().trim(),
    };
    if(!obj.date || !obj.start_time || !obj.end_time) continue;
    obj._start = parseBangkokDateTime(obj.date, obj.start_time);
    obj._end   = parseBangkokDateTime(obj.date, obj.end_time);
    items.push(obj);
  }
  items.sort((a,b)=> a._start - b._start || a.period - b.period);
  return items;
}

// ----- Filtering & Status -----
function getTodayItems(items, todayDateISO){
  return items.filter(x => x.date === todayDateISO);
}
function getCurrentStatus(item, now){
  if(now < item._start) return "upcoming";
  if(now >= item._end)  return "past";
  return "now";
}
function getTimeLeftInMinutes(item, now){
  return minutesDiff(item._end, now);
}
function pickCurrentItem(items, now){
  const overlapping = items.filter(x => now >= x._start && now < x._end);
  if(overlapping.length === 0) return null;
  overlapping.sort((a,b)=> (b._end - b._start) - (a._end - a._start));
  return overlapping[0];
}
function pickNextUp(items, now){
  const fut = items.filter(x => x._start > now);
  return fut.length ? fut[0] : null;
}

// ----- Rendering -----
function renderNextUp(items, now){
  const box = document.getElementById("nextUpBody");
  box.innerHTML = "";

  const current = pickCurrentItem(items, now);
  const next = current ? items.find(x => x._start >= current._end) : pickNextUp(items, now);

  if(current){
    const leftMin = getTimeLeftInMinutes(current, now);
    const el = document.createElement("div");
    el.className = "nextup-item";
    el.innerHTML = `
      <div class=\"row\">
        <span class=\"badge primary\">กำลังเรียน</span>
        <span class=\"mono subtle\">เหลือ ~ ${Math.max(0,leftMin)} นาที</span>
      </div>
      <div class=\"title\">${escapeHtml(current.subject_name)} <span class=\"muted\">(${escapeHtml(current.subject_code)})</span></div>
      <div class=\"meta\">
        คาบที่ ${current.period} • ครู ${escapeHtml(current.teacher)} • ${escapeHtml(current.room)} • ${hhmmRange(current)}
      </div>
    `;
    box.appendChild(el);
  }

  if(next){
    const minsToStart = Math.max(0, Math.round((next._start - now)/60000));
    const wrap = document.createElement("div");
    wrap.className = "nextup-item";
    wrap.innerHTML = `
      <div class=\"row\">
        <span class=\"badge ok\">คาบถัดไป</span>
        <span class=\"mono subtle\">เริ่มใน ~ ${minsToStart} นาที</span>
      </div>
      <div class=\"title\">${escapeHtml(next.subject_name)} <span class=\"muted\">(${escapeHtml(next.subject_code)})</span></div>
      <div class=\"meta\">
        คาบที่ ${next.period} • ครู ${escapeHtml(next.teacher)} • ${escapeHtml(next.room)} • ${hhmmRange(next)}
      </div>
    `;
    box.appendChild(wrap);
  }

  if(!current && !next){
    box.innerHTML = `<div class=\"empty\">วันนี้ไม่มีคาบถัดไป</div>`;
  }
}

function renderTable(items){
  const tbody = document.getElementById("tbodyToday");
  const emptyCard = document.getElementById("emptyCard");
  tbody.innerHTML = "";

  if(items.length === 0){
    emptyCard.classList.remove("hidden");
    document.getElementById("tableWrap").classList.add("hidden");
    return;
  } else {
    emptyCard.classList.add("hidden");
    document.getElementById("tableWrap").classList.remove("hidden");
  }

  const now = nowBangkok();

  for(const it of items){
    const tr = document.createElement("tr");
    const st = getCurrentStatus(it, now);
    tr.classList.add(st === "now" ? "current" : (st === "past" ? "past" : "future"));

    const timeLeft = getTimeLeftInMinutes(it, now);
    const timeCell = st==="now" ? `เหลือ ~ <span class=\"mono\">${Math.max(0,timeLeft)}</span> นาที`
                   : (st==="upcoming" ? "ยังไม่เริ่ม" : "จบแล้ว");

    const noteHtml = renderNoteCell(it.note);

    tr.innerHTML = `
      <td class=\"mono\">${it.period}</td>
      <td>${escapeHtml(it.subject_name)} ${st==="now" ? '<span class=\"badge primary\">กำลังเรียน</span>' : ""}</td>
      <td class=\"mono\">${escapeHtml(it.subject_code)}</td>
      <td>${escapeHtml(it.teacher)}</td>
      <td>${escapeHtml(it.room)}</td>
      <td class=\"cell-time mono\">${hhmmRange(it)}</td>
      <td class=\"mono\">${timeCell}</td>
      <td class=\"cell-note\">${noteHtml}</td>
    `;
    tbody.appendChild(tr);
  }

  // bind modal buttons
  tbody.querySelectorAll('[data-note-full]').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      openNoteModal(btn.getAttribute('data-note-full'));
    });
  });
}

function renderNoteCell(note){
  if(!note) return `<span class=\"muted\">—</span>`;

  const badges = [];
  const low = note.toLowerCase();
  if(low.includes("ส่งงาน")) badges.push('<span class=\"badge warn\">ส่งงาน</span>');
  if(low.includes("สอบ")) badges.push('<span class=\"badge danger\">สอบ</span>');
  if(low.includes("เตรียมอุปกรณ์")) badges.push('<span class=\"badge ok\">เตรียมอุปกรณ์</span>');
  if(low.includes("พรีเซน") || low.includes("พรีเซนต์") || low.includes("present")) badges.push('<span class=\"badge warn\">พรีเซนต์</span>');

  const text = escapeHtml(note);
  const truncated = `<div class=\"note-trunc\">${text}</div>`;
  const actions = text.length > 60 ? `<div class=\"note-actions\"><button class=\"icon-btn\" data-note-full=\"${encodeHtmlAttr(note)}\">ดูทั้งหมด</button></div>` : "";

  return `${badges.join(" ")} ${truncated} ${actions}`;
}

// ----- Modal -----
function openNoteModal(text){
  const dlg = document.getElementById("noteModal");
  document.getElementById("modalBody").textContent = text;
  dlg.showModal();
}
function closeNoteModal(){
  document.getElementById("noteModal").close();
}

// ----- Toast -----
let toastTimer=null;
function showToast(text){
  const t = document.getElementById("toast");
  t.textContent=text;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(()=> t.classList.remove("show"), 2200);
}

// ----- Main flow -----
async function boot(){
  const today = nowBangkok();
  document.getElementById("todayTh").textContent = toBuddhistThaiDateString(today);

  const sel = document.getElementById("weekdayFilter");
  sel.value = STATE.weekdayFilter;
  sel.addEventListener("change", ()=>{
    STATE.weekdayFilter = sel.value;
    saveWeekdayPref(STATE.weekdayFilter);
    refreshView();
  });

  document.getElementById("modalClose").addEventListener("click", closeNoteModal);
  document.getElementById("modalOk").addEventListener("click", closeNoteModal);

  document.getElementById("refreshBtn").addEventListener("click", async ()=>{
    try{
      await reloadData();
      showToast("อัปเดตข้อมูลล่าสุดแล้ว");
    }catch{
      showToast("รีเฟรชไม่สำเร็จ");
      document.getElementById("errorCard").classList.remove("hidden");
    }
  });

  document.getElementById("printBtn").addEventListener("click", ()=> window.print());

  try{
    await reloadData();
  }catch(err){
    console.warn("Fetch failed, using sample data", err);
    useSampleData();
  }

  if(STATE.timerId) clearInterval(STATE.timerId);
  STATE.timerId = setInterval(tick, 1000);

  if(STATE.refreshId) clearInterval(STATE.refreshId);
  STATE.refreshId = setInterval(async ()=>{
    try{ await reloadData(true); }catch{}
  }, 60000);
}

async function reloadData(silent=false){
  const items = await fetchSheetData(SHEET_ID, SHEET_NAME);
  STATE.cache = items;
  STATE.lastFetchAt = Date.now();
  document.getElementById("errorCard").classList.add("hidden");
  if(!silent) refreshView();
  else refreshView(true);
}

function refreshView(silent=false){
  const now = nowBangkok();
  const weekdayToday = weekdayThai(now);

  const filterDay = STATE.weekdayFilter === "วันนี้" ? weekdayToday : STATE.weekdayFilter;
  const items = STATE.cache
    .filter(x => x.weekday_th === filterDay && x.date)
    .sort((a,b)=> a._start - b._start);

  STATE.viewItems = items;

  document.getElementById("clockNow").textContent = now.toTimeString().slice(0,8);

  renderNextUp(items, now);
  renderTable(items);

  if(!silent) {
    const main = document.querySelector('main');
    main.style.opacity="0.98";
    requestAnimationFrame(()=>{ main.style.opacity="1" });
  }
}

function tick(){
  const now = nowBangkok();
  document.getElementById("clockNow").textContent = now.toTimeString().slice(0,8);
  fastUpdateTimes(now);
  renderNextUp(STATE.viewItems, now);
}

function fastUpdateTimes(now){
  const rows = document.querySelectorAll("#tbodyToday tr");
  if(rows.length !== STATE.viewItems.length) {
    renderTable(STATE.viewItems);
    return;
  }
  for(let i=0;i<STATE.viewItems.length;i++){
    const it = STATE.viewItems[i];
    const st = getCurrentStatus(it, now);
    const tr = rows[i];
    tr.classList.remove("past","current","future");
    tr.classList.add(st==="now"?"current":(st==="past"?"past":"future"));

    const td = tr.children[6];
    if(st==="now"){
      const left = Math.max(0, getTimeLeftInMinutes(it, now));
      td.innerHTML = `เหลือ ~ <span class=\"mono\">${left}</span> นาที`;
    }else if(st==="upcoming"){
      td.textContent = "ยังไม่เริ่ม";
    }else{
      td.textContent = "จบแล้ว";
    }

    const subjTd = tr.children[1];
    const hadBadge = subjTd.querySelector(".badge.primary");
    if(st==="now" && !hadBadge){
      subjTd.innerHTML = `${escapeHtml(it.subject_name)} <span class=\"badge primary\">กำลังเรียน</span>`;
    }else if(st!=="now" && hadBadge){
      subjTd.innerHTML = `${escapeHtml(it.subject_name)}`;
    }
  }
}

// ----- Helpers -----
function weekdayThai(d){
  return ["อาทิตย์","จันทร์","อังคาร","พุธ","พฤหัสบดี","ศุกร์","เสาร์"][d.getDay()];
}
function escapeHtml(s){
  return s.replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[m]));
}
function encodeHtmlAttr(s){
  return s.replace(/"/g,'&quot;').replace(/</g,'&lt;');
}
function useSampleData(){
  const sampleCSV = `date,weekday_th,period,subject_name,subject_code,teacher,room,start_time,end_time,note
2025-10-06,จันทร์,1,คณิตศาสตร์เพิ่มเติม,MA312,ครูวันชัย,ห้อง 401,08:30,09:20,ส่งแบบฝึกหัด บทที่ 3
2025-10-06,จันทร์,2,ฟิสิกส์,PH201,ครูไอซ์,ห้อง 402,09:30,10:20,เตรียมเครื่องคิดเลข
`;
  const lines = sampleCSV.trim().split("\n");
  const items = [];
  for(let i=1;i<lines.length;i++){
    const [date,weekday_th,period,subject_name,subject_code,teacher,room,start_time,end_time,note] = lines[i].split(",");
    const obj = {
      date, weekday_th, period:Number(period), subject_name, subject_code,
      teacher, room, start_time, end_time, note
    };
    obj._start = parseBangkokDateTime(obj.date, obj.start_time);
    obj._end   = parseBangkokDateTime(obj.date, obj.end_time);
    items.push(obj);
  }
  items.sort((a,b)=> a._start - b._start);
  STATE.cache = items;
  refreshView();
}

// ----- Start -----
window.addEventListener("DOMContentLoaded", boot);
