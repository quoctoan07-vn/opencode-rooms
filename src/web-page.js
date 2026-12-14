export function page() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>OpenCode Rooms</title>
<style>

  :root {
    color-scheme: dark;
    --desktop:#0b0d12;
    --window:rgba(30,31,36,.88);
    --window-solid:#1d1e23;
    --sidebar:rgba(255,255,255,.035);
    --card:rgba(255,255,255,.045);
    --card-strong:rgba(255,255,255,.07);
    --line:rgba(255,255,255,.09);
    --line-strong:rgba(255,255,255,.15);
    --text:#f5f5f7;
    --muted:#98989f;
    --faint:#6e6e76;
    --accent:#0a84ff;
    --accent-2:#64d2ff;
    --green:#30d158;
    --amber:#ffd60a;
    --red:#ff453a;
    --radius:14px;
  }
  * { box-sizing:border-box; }
  html, body { height:100%; }
  body {
    margin:0;
    background:var(--desktop);
    color:var(--text);
    font:13px/1.45 -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Helvetica Neue", Inter, system-ui, sans-serif;
    -webkit-font-smoothing:antialiased;
    text-rendering:optimizeLegibility;
  }
  button, input, select, textarea { font:inherit; }
  button { cursor:pointer; }
  .wallpaper {
    position:fixed; inset:0; pointer-events:none;
    background:
      radial-gradient(900px 600px at 12% 8%, #30456b 0, transparent 62%),
      radial-gradient(800px 640px at 92% 90%, #55335f 0, transparent 60%),
      radial-gradient(700px 500px at 55% 38%, #24384f 0, transparent 58%),
      linear-gradient(135deg, #10141c 0%, #090b0f 100%);
  }
  .overlay { position:fixed; inset:0; display:none; align-items:center; justify-content:center; padding:20px; z-index:9; background:rgba(0,0,0,.42); backdrop-filter:blur(7px); }
  .overlay.open { display:flex; }
  .panel {
    width:min(1120px,100%); height:min(860px,calc(100vh - 40px));
    display:flex; flex-direction:column; overflow:hidden;
    background:linear-gradient(180deg, rgba(36,37,43,.92), rgba(24,25,30,.91));
    border:1px solid rgba(255,255,255,.14); border-radius:16px;
    box-shadow:0 34px 100px rgba(0,0,0,.62), 0 2px 12px rgba(0,0,0,.35), inset 0 1px 0 rgba(255,255,255,.1);
    backdrop-filter:blur(42px) saturate(170%);
  }
  .titlebar {
    height:52px; flex:0 0 52px; display:flex; align-items:center; gap:12px;
    padding:0 16px; border-bottom:1px solid var(--line);
    background:rgba(255,255,255,.025); user-select:none;
  }
  .traffic { display:flex; gap:8px; width:70px; align-items:center; }
  .traffic-button { width:12px; height:12px; padding:0; border:0; border-radius:50%; box-shadow:inset 0 0 0 .5px rgba(0,0,0,.25); }
  .traffic-button.close { background:#ff5f57; }
  .traffic-button.close:hover { background:#ff6b63; }
  .traffic-button.min { background:#febc2e; }
  .traffic-button.zoom { background:#28c840; }
  .window-title { flex:1; text-align:center; font-weight:600; font-size:13px; color:rgba(245,245,247,.78); letter-spacing:.01em; }
  .titlebar-right { width:70px; display:flex; justify-content:flex-end; }
  .local-pill { border:1px solid var(--line); background:rgba(255,255,255,.04); color:var(--muted); border-radius:999px; padding:3px 8px; font-size:10px; }
  .window-body { flex:1; min-height:0; display:flex; flex-direction:column; padding:18px 22px 18px; overflow:hidden; }
  .head { display:flex; align-items:center; gap:16px; }
  .head > div:first-child { flex:1; min-width:0; }
  h1 { margin:0 0 2px; font-size:23px; line-height:1.15; font-weight:700; letter-spacing:-.025em; }
  .sub { color:var(--muted); font-size:12px; }
  .head-actions { display:flex; align-items:center; gap:8px; }
  .head-actions .badge, .head-actions .ghost { height:32px; display:inline-flex; align-items:center; }
  .primary, .ghost { min-height:32px; }
  .primary { display:inline-flex; align-items:center; justify-content:center; }
  .toolbar { display:flex; align-items:flex-end; gap:10px; margin-top:14px; }
  .roompick { flex:1; min-width:220px; }
  .newroomcard { border:1px solid var(--line); background:rgba(255,255,255,.04); border-radius:12px; padding:12px; margin-top:10px; }
  .newroomcard[hidden] { display:none; }
  .newroomgrid { display:grid; grid-template-columns:1fr 1fr; gap:0 12px; }
  label { display:block; margin:0 0 5px; color:var(--muted); font-size:11px; letter-spacing:.01em; }
  input, select, textarea {
    width:100%; color:var(--text); background:rgba(255,255,255,.055);
    border:1px solid rgba(255,255,255,.1); border-radius:7px; padding:7px 9px; outline:none;
    box-shadow:inset 0 1px 0 rgba(255,255,255,.04);
  }
  input::placeholder, textarea::placeholder { color:var(--faint); }
  input:focus, select:focus, textarea:focus { border-color:rgba(10,132,255,.7); box-shadow:0 0 0 3px rgba(10,132,255,.18); }
  select option { background:#1c1d22; color:var(--text); }
  select option:checked { background:rgba(10,132,255,.35); color:#fff; }
  details, summary { background:transparent; color:var(--text); }
  details summary { color:var(--muted); }
  details[open] summary { color:var(--text); }
  input[type="checkbox"] { accent-color:var(--accent); }
  select { appearance:none; padding-right:26px; background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath d='M1 1l4 4 4-4' fill='none' stroke='%2398989f' stroke-width='1.4' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E"); background-repeat:no-repeat; background-position:right 9px center; }
  textarea { resize:vertical; }
  .badge { display:inline-flex; align-items:center; gap:6px; border:1px solid var(--line); border-radius:999px; padding:4px 9px; font-size:11px; color:var(--muted); background:rgba(255,255,255,.035); }
  .badge:before { content:""; width:6px; height:6px; border-radius:50%; background:var(--faint); }
  .badge.active { color:#b8f5c1; border-color:rgba(48,209,88,.28); background:rgba(48,209,88,.1); }
  .badge.active:before { background:var(--green); box-shadow:0 0 8px rgba(48,209,88,.65); }
  .badge.closed { color:#ffc4bf; border-color:rgba(255,69,58,.28); background:rgba(255,69,58,.1); }
  .badge.closed:before { background:var(--red); }
  .ghost { background:rgba(255,255,255,.055); color:var(--text); border:1px solid rgba(255,255,255,.1); border-radius:7px; padding:6px 10px; box-shadow:inset 0 1px 0 rgba(255,255,255,.05); }
  .ghost:hover { background:rgba(255,255,255,.09); }
  .primary { background:linear-gradient(180deg, #2f9bff, #0a84ff); color:#fff; border:0; border-radius:7px; padding:7px 12px; font-weight:600; box-shadow:0 1px 2px rgba(0,0,0,.25), inset 0 1px 0 rgba(255,255,255,.2); }
  .primary:hover { background:linear-gradient(180deg, #43a4ff, #0b7cf0); }
  .primary:disabled { opacity:.45; cursor:not-allowed; }
  .danger { min-height:32px; display:inline-flex; align-items:center; border:1px solid rgba(255,69,58,.3); background:rgba(255,69,58,.1); color:#ffb4ae; border-radius:7px; padding:0 11px; font-size:12px; }
  .danger:hover { background:rgba(255,69,58,.18); }
  .tabs { display:flex; width:max-content; gap:2px; margin:14px 0 12px; padding:3px; background:rgba(255,255,255,.045); border:1px solid var(--line); border-radius:9px; }
  .tab { border:0; background:transparent; color:var(--muted); padding:5px 12px; border-radius:7px; font-size:12px; font-weight:500; }
  .tab:hover { color:var(--text); }
  .tab.active { color:var(--text); background:rgba(255,255,255,.12); box-shadow:0 1px 2px rgba(0,0,0,.2), inset 0 1px 0 rgba(255,255,255,.08); }
  .count { display:inline-block; min-width:17px; text-align:center; border-radius:999px; background:rgba(255,255,255,.09); color:var(--muted); font-size:9.5px; padding:1px 5px; margin-left:4px; }
  .tabpane { flex:1; min-height:0; display:flex; flex-direction:column; }
  .tabpane[hidden] { display:none; }
  .roommeta { border:1px solid var(--line); background:rgba(255,255,255,.035); border-radius:12px; padding:11px 13px; margin-bottom:12px; box-shadow:inset 0 1px 0 rgba(255,255,255,.035); }
  .roomtitle { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
  .roomname { font-weight:650; font-size:15px; letter-spacing:-.01em; }
  .roomid { color:var(--faint); font-size:10.5px; }
  .purpose { color:#c9c9cf; font-size:12px; margin-top:3px; }
  .metaline { display:flex; gap:14px; flex-wrap:wrap; color:var(--muted); font-size:10.5px; margin-top:7px; }
  .metaline code { color:#a8c7ff; }
  .planbox { margin-top:9px; border-top:1px solid var(--line); padding-top:8px; }
  .planhead { display:flex; align-items:center; gap:7px; flex-wrap:wrap; font-size:10.5px; color:var(--muted); }
  .planstatus { border-radius:999px; padding:1px 7px; font-size:9px; text-transform:uppercase; letter-spacing:.03em; border:1px solid rgba(255,255,255,.13); }
  .planstatus.approved { color:#b8f5c1; border-color:rgba(48,209,88,.3); background:rgba(48,209,88,.1); }
  .planstatus.rejected { color:#ffc4bf; border-color:rgba(255,69,58,.3); background:rgba(255,69,58,.1); }
  .planstatus.draft { color:#ffe58f; border-color:rgba(255,214,10,.3); background:rgba(255,214,10,.1); }
  .plantext { color:#c9c9cf; font-size:11px; white-space:pre-wrap; max-height:110px; overflow:auto; margin-top:5px; }
  .planactions { display:flex; gap:6px; margin-top:7px; }
  .planactions button { padding:4px 9px; font-size:11px; }
  .chatwrap { flex:1; min-height:0; display:grid; grid-template-columns:220px minmax(0,1fr); gap:12px; }
  .members { border:1px solid var(--line); background:var(--sidebar); border-radius:12px; padding:9px; overflow:auto; }
  .sidehead { font-size:10.5px; letter-spacing:.06em; text-transform:uppercase; color:var(--faint); padding:2px 4px 8px; }
  .member { width:100%; text-align:left; border:1px solid transparent; background:transparent; color:var(--text); border-radius:9px; padding:7px 8px; display:flex; gap:8px; align-items:flex-start; }
  .member:hover { background:rgba(255,255,255,.045); }
  .member.selected { background:rgba(10,132,255,.14); border-color:rgba(10,132,255,.25); }
  .statusdot { width:7px; height:7px; border-radius:50%; background:#5b5b63; margin-top:6px; flex:0 0 auto; }
  .statusdot.working { background:var(--green); box-shadow:0 0 9px rgba(48,209,88,.65); }
  .statusdot.stale { background:var(--amber); box-shadow:0 0 7px rgba(255,214,10,.5); }
  .membermain { min-width:0; flex:1; }
  .membername { font-weight:600; font-size:12px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .membermeta { color:var(--muted); font-size:10px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .chatmain { min-width:0; min-height:0; display:flex; flex-direction:column; border:1px solid var(--line); background:rgba(0,0,0,.14); border-radius:12px; overflow:hidden; }
  .chathead { display:flex; justify-content:space-between; align-items:center; gap:10px; padding:8px 12px; border-bottom:1px solid var(--line); color:var(--muted); font-size:11px; background:rgba(255,255,255,.02); }
  .chatheadline { display:flex; align-items:center; gap:8px; min-width:0; }
  .chathead select { width:auto; max-width:190px; padding:4px 26px 4px 7px; font-size:11px; }
  .live { display:flex; align-items:center; gap:6px; flex:0 0 auto; }
  .messages { flex:1 1 0; min-height:0; overflow:auto; padding:16px 16px 8px; scroll-behavior:smooth; }
  .chat-empty { color:var(--muted); text-align:center; padding:44px 18px; font-size:12px; }
  .daysep { text-align:center; color:var(--faint); font-size:10px; margin:12px 0 12px; position:relative; }
  .daysep:before { content:""; position:absolute; left:0; right:0; top:50%; border-top:1px solid var(--line); z-index:0; }
  .daysep span { position:relative; z-index:1; background:rgba(22,23,27,.9); padding:0 8px; }
  .msgrow { display:flex; gap:8px; margin:9px 0; align-items:flex-start; }
  .msgrow.operator { flex-direction:row-reverse; }
  .avatar { width:28px; height:28px; flex:0 0 28px; border-radius:50%; display:grid; place-items:center; color:#fff; font-size:10px; font-weight:700; background:linear-gradient(135deg, hsl(var(--hue,210) 55% 55%), hsl(calc(var(--hue,210) + 28) 50% 36%)); box-shadow:0 1px 2px rgba(0,0,0,.25), inset 0 1px 0 rgba(255,255,255,.25); }
  .bubble { min-width:0; max-width:min(680px,88%); background:rgba(255,255,255,.075); border:1px solid rgba(255,255,255,.07); border-radius:14px; border-bottom-left-radius:5px; padding:8px 10px; box-shadow:0 1px 2px rgba(0,0,0,.12); }
  .msgrow.operator .bubble { background:linear-gradient(135deg, #1a8cff, #006ad8); border-color:rgba(255,255,255,.12); border-radius:14px; border-bottom-right-radius:5px; box-shadow:0 2px 8px rgba(0,80,190,.2); }
  .msghead { display:flex; align-items:center; gap:6px; flex-wrap:wrap; font-size:11px; color:rgba(255,255,255,.55); }
  .msghead b { color:#f2f2f7; font-size:11px; }
  .msgrow.operator .msghead, .msgrow.operator .msghead b { color:rgba(255,255,255,.78); }
  .arrow { color:rgba(255,255,255,.35); }
  .kind { border:1px solid rgba(255,255,255,.16); border-radius:999px; padding:0 5px; font-size:8.5px; text-transform:uppercase; letter-spacing:.04em; }
  .msgtime { margin-left:auto; font-size:9.5px; }
  .msgtext { white-space:pre-wrap; overflow-wrap:anywhere; font-size:12.5px; margin-top:3px; }
  .msgmeta { color:rgba(255,255,255,.38); font-size:9.5px; margin-top:4px; }
  .msgrow.operator .msgmeta { color:rgba(255,255,255,.55); }
  .msgfoot { display:flex; align-items:center; gap:8px; }
  .replybtn { border:0; background:transparent; color:rgba(255,255,255,.42); font-size:9.5px; padding:2px 0; opacity:0; transition:opacity .12s; }
  .msgrow:hover .replybtn, .replybtn:focus { opacity:1; }
  .msgrow.operator .replybtn { color:rgba(255,255,255,.6); }
  .replyquote { border-left:2px solid rgba(255,255,255,.45); padding:2px 7px; margin:3px 0 4px; color:rgba(255,255,255,.7); font-size:10.5px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .replybar { display:flex; align-items:center; gap:8px; border-left:3px solid var(--accent); background:rgba(10,132,255,.1); border-radius:7px; padding:5px 8px; margin-bottom:7px; }
  .replybar[hidden] { display:none; }
  .replymain { min-width:0; flex:1; }
  .replylabel { color:#8fc7ff; font-size:10px; text-transform:uppercase; letter-spacing:.04em; }
  .replytext { color:#c9d8ea; font-size:11px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .composer { flex:0 0 auto; border-top:1px solid var(--line); padding:10px; background:rgba(255,255,255,.025); }
  .composerrow { display:flex; align-items:center; gap:8px; margin-bottom:7px; }
  .composerrow select { width:auto; min-width:155px; padding:5px 26px 5px 7px; font-size:11px; }
  .hint { color:var(--faint); font-size:10px; }
  .composer textarea { min-height:56px; max-height:150px; resize:vertical; font-size:13px; background:rgba(0,0,0,.16); }
  .composerbar { display:flex; align-items:center; gap:9px; margin-top:7px; }
  .composerbar .msg { flex:1; }
  .composerbar .primary { margin-left:auto; }
  .msg { color:var(--muted); font-size:11px; min-height:14px; }
  .dots { display:inline-flex; gap:2px; align-items:center; vertical-align:middle; }
  .dots i { width:4px; height:4px; border-radius:50%; background:var(--accent-2); animation:dotpulse 1.2s infinite ease-in-out; }
  .dots i:nth-child(2) { animation-delay:.15s; }
  .dots i:nth-child(3) { animation-delay:.3s; }
  @keyframes dotpulse { 0%,80%,100% { opacity:.22; transform:translateY(0); } 40% { opacity:1; transform:translateY(-2px); } }
  .sectionbar { display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:8px; color:var(--muted); font-size:11px; }
  .spawncard { border:1px solid rgba(10,132,255,.25); background:rgba(10,132,255,.07); border-radius:12px; padding:14px; margin-bottom:14px; }
  .spawncard[hidden] { display:none; }
  .spawngrid { display:grid; grid-template-columns:1fr 1fr; gap:0 12px; }
  .spawncard textarea { min-height:84px; }
  .spawncard .switch { display:flex; gap:8px; align-items:center; margin-top:12px; color:var(--muted); font-size:12px; }
  .spawncard .switch input { width:auto; }
  .sectionbar button { padding:4px 9px; font-size:11px; }
  .tasks { overflow:auto; flex:1; min-height:0; padding-right:2px; }
  .task { border:1px solid var(--line); background:rgba(255,255,255,.04); border-radius:12px; padding:11px 13px; margin-bottom:9px; box-shadow:inset 0 1px 0 rgba(255,255,255,.03); }
  .taskhead { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
  .tasktitle { font-weight:600; flex:1; min-width:180px; }
  .taskstatus { border-radius:999px; padding:1px 7px; font-size:8.5px; text-transform:uppercase; letter-spacing:.03em; border:1px solid rgba(255,255,255,.13); color:var(--muted); }
  .taskstatus.in_progress { color:#9ecbff; border-color:rgba(10,132,255,.3); background:rgba(10,132,255,.1); }
  .taskstatus.completed { color:#b8f5c1; border-color:rgba(48,209,88,.3); background:rgba(48,209,88,.1); }
  .taskstatus.failed { color:#ffc4bf; border-color:rgba(255,69,58,.3); background:rgba(255,69,58,.1); }
  .taskstatus.pending { color:#ffe58f; border-color:rgba(255,214,10,.3); background:rgba(255,214,10,.1); }
  .priority { font-size:8.5px; text-transform:uppercase; letter-spacing:.04em; color:var(--muted); }
  .priority.high { color:#ffb3ad; }
  .taskmeta { color:var(--muted); font-size:10px; margin-top:5px; display:flex; gap:10px; flex-wrap:wrap; }
  .taskdesc { color:#c9c9cf; font-size:12px; white-space:pre-wrap; margin-top:5px; }
  .taskresult { margin-top:6px; color:#b9c6d6; font-size:11px; white-space:pre-wrap; }
  .taskresult summary { cursor:pointer; color:var(--muted); font-size:10px; }
  .bots { flex:1; overflow:auto; min-height:0; padding-right:2px; }
  .botgrid { display:grid; grid-template-columns:minmax(0,1fr) 285px; gap:16px; }
  .formcol { background:rgba(255,255,255,.03); border:1px solid var(--line); border-radius:12px; padding:14px; }
  .formcol .switch { display:flex; gap:8px; align-items:center; margin-top:12px; color:var(--muted); font-size:12px; }
  .formcol .switch input { width:auto; }
  .row { display:flex; gap:8px; align-items:center; margin-top:12px; flex-wrap:wrap; }
  .actionbar { display:flex; align-items:center; gap:8px; margin-top:12px; flex-wrap:wrap; }
  .actionbar .msg { flex:1; min-width:120px; }
  .actionbar .primary { margin-left:auto; }
  .actionbar .danger { margin-right:8px; }
  .botcard { border:1px solid var(--line); background:rgba(255,255,255,.04); border-radius:12px; padding:14px; height:max-content; }
  .botcard h2 { font-size:10.5px; margin:0 0 9px; color:var(--faint); text-transform:uppercase; letter-spacing:.06em; }
  .botcard .big { display:flex; align-items:center; gap:8px; font-weight:650; }
  .botcard .kv { margin-top:7px; font-size:11px; color:var(--muted); }
  .botcard .kv b { color:#e5e5ea; font-weight:600; }
  .botprompt { margin-top:9px; border-top:1px solid var(--line); padding-top:8px; color:#b9c2cf; font-size:10.5px; white-space:pre-wrap; max-height:150px; overflow:auto; }
  .empty { color:var(--muted); padding:14px 0; }
  .err { color:#ffb3ad; }
  .muted { color:var(--muted); }
  code { color:#a8c7ff; font-size:.95em; }
  .fab { position:fixed; right:24px; bottom:24px; z-index:10; border:1px solid rgba(255,255,255,.16); background:rgba(36,37,44,.72); color:#f5f5f7; border-radius:999px; padding:10px 16px; font-weight:600; cursor:pointer; box-shadow:0 10px 30px rgba(0,0,0,.42), inset 0 1px 0 rgba(255,255,255,.12); backdrop-filter:blur(22px) saturate(160%); }
  .fab:before { content:""; display:inline-block; width:7px; height:7px; border-radius:50%; background:var(--accent); margin-right:7px; box-shadow:0 0 10px rgba(10,132,255,.8); vertical-align:1px; }
  .fab:hover { background:rgba(48,49,57,.82); }
  .overlay.open ~ .fab { display:none; }
  ::-webkit-scrollbar { width:8px; height:8px; }
  ::-webkit-scrollbar-thumb { background:rgba(255,255,255,.14); border-radius:999px; }
  ::-webkit-scrollbar-track { background:transparent; }
  @media (max-width:760px) {
    .overlay { padding:0; }
    .panel { height:100dvh; border-radius:0; }
    .window-body { padding:14px; }
    .head { align-items:flex-start; flex-direction:column; gap:8px; }
    .head-actions { width:100%; }
    .chatwrap { grid-template-columns:1fr; }
    .members { display:none; }
    .botgrid { grid-template-columns:1fr; }
    .spawngrid, .newroomgrid { grid-template-columns:1fr; }
    .chathead { flex-wrap:wrap; }
    .chatheadline { flex:1 1 100%; }
    .chathead select { max-width:100%; }
    .live { width:100%; justify-content:flex-end; }
    .hint { display:none; }
    .composerrow select { width:100%; }
    .composerbar { flex-wrap:wrap; }
    .titlebar { padding:0 12px; }
    .window-title { font-size:12px; }
  }

</style>
</head>
<body>
<div class="wallpaper"></div>
<div class="overlay" id="overlay">
  <div class="panel" role="dialog" aria-modal="true" aria-label="OpenCode rooms">
    <div class="titlebar">
      <div class="traffic">
        <button class="traffic-button close" id="close" aria-label="Close" title="Close"></button>
        <span class="traffic-button min" aria-hidden="true"></span>
        <span class="traffic-button zoom" aria-hidden="true"></span>
      </div>
      <div class="window-title">OpenCode Rooms</div>
      <div class="titlebar-right"></div>
    </div>
    <div class="window-body">
      <div class="head">
        <div>
          <h1>Rooms</h1>
          <div class="sub" id="sub">Live room chat, task board and bot configuration.</div>
        </div>
        <div class="head-actions">
          <span class="badge" id="roomStatus">no room</span>
        </div>
      </div>
      <div class="toolbar">
        <div class="roompick">
          <label for="room">Room</label>
          <select id="room"></select>
        </div>
        <button class="ghost" id="newRoomToggle" type="button">New room</button>
      </div>
      <div class="newroomcard" id="newRoomForm" hidden>
        <div class="newroomgrid">
          <div><label for="sessionSelect">Session</label><select id="sessionSelect"></select></div>
          <div><label for="newRoomName">Room name</label><input id="newRoomName" placeholder="e.g. frontend-fix"></div>
        </div>
        <div class="actionbar"><span class="msg" id="newRoomMsg"></span><button class="ghost" id="newRoomCancel" type="button">Cancel</button><button class="primary" id="createRoomBtn" type="button">Create room</button></div>
      </div>
      <nav class="tabs" role="tablist" aria-label="Room views">
        <button class="tab active" data-tab="chat" role="tab" aria-selected="true">Chat <span class="count" id="chatCount">0</span></button>
        <button class="tab" data-tab="tasks" role="tab" aria-selected="false">Tasks <span class="count" id="taskCount">0</span></button>
        <button class="tab" data-tab="bots" role="tab" aria-selected="false">Bots</button>
      </nav>
      <section class="tabpane" id="tab-chat">
        <div class="roommeta" id="roommeta"></div>
        <div class="chatwrap">
          <aside class="members">
            <div class="sidehead">Members</div>
            <div id="members"></div>
          </aside>
          <div class="chatmain">
            <div class="chathead">
              <div class="chatheadline">
                <span id="chatheadline">Conversation</span>
                <select id="filter" aria-label="Filter messages by sender"></select>
              </div>
              <span class="live" id="live"></span>
            </div>
            <div class="messages" id="messages"></div>
            <div class="composer">
              <div class="replybar" id="replybar" hidden>
                <div class="replymain">
                  <div class="replylabel" id="replylabel"></div>
                  <div class="replytext" id="replytext"></div>
                </div>
                <button class="ghost" id="replycancel" type="button">Cancel</button>
              </div>
              <div class="composerrow">
                <select id="to" aria-label="Message recipient"></select>
                <span class="hint">operator messages are saved in the room and delivered to idle bots.</span>
              </div>
              <textarea id="text" placeholder="Message the room…"></textarea>
              <div class="composerbar">
                <span class="msg" id="sendmsg"></span>
                <button class="primary" id="send">Send</button>
              </div>
            </div>
          </div>
        </div>
      </section>
      <section class="tabpane" id="tab-tasks" hidden>
        <div class="sectionbar"><span>Task board</span><span id="taskSummary"></span></div>
        <div class="tasks" id="tasks"></div>
      </section>
      <section class="tabpane" id="tab-bots" hidden>
        <div class="bots">
          <div class="sectionbar"><span>Bot configuration</span><button class="ghost" id="spawnToggle" type="button">+ Add bot</button></div>
          <div class="spawncard" id="spawnForm" hidden>
            <div class="spawngrid">
              <div><label for="spawnName">Name</label><input id="spawnName" autocomplete="off" placeholder="e.g. reviewer"></div>
              <div><label for="spawnRole">Role</label><input id="spawnRole" autocomplete="off" placeholder="coder / reviewer / tester"></div>
              <div><label for="spawnModel">Model</label><select id="spawnModel"><option value="">Inherit from session</option></select></div>
              <div><label for="spawnAgent">Agent</label><select id="spawnAgent"><option value="">Inherit from session</option></select></div>
            </div>
            <label for="spawnTier">Model tier</label>
            <select id="spawnTier"><option value="">Use room default</option><option value="cheap">Cheap</option><option value="balanced">Balanced</option><option value="strong">Strong</option></select>
            <label for="spawnPrompt">Job prompt</label>
            <textarea id="spawnPrompt" placeholder="Persistent role and work instructions..."></textarea>
            <div class="switch"><input type="checkbox" id="spawnWorktree"><label for="spawnWorktree" style="margin:0">Isolated git worktree</label></div>
            <div class="actionbar"><span class="msg" id="spawnMsg"></span><button class="ghost" id="spawnCancel" type="button">Cancel</button><button class="primary" id="spawnCreate" type="button">Create bot</button></div>
          </div>
          <div class="botgrid">
            <div class="formcol">
              <label for="member">Bot</label>
              <select id="member"></select>
              <div id="editor">
                <label for="name">Name</label>
                <input id="name" autocomplete="off">
                <label for="role">Role</label>
                <input id="role" autocomplete="off">
                <label for="model">Model</label>
                <select id="model"><option value="">Inherit from session</option></select>
                <label for="agent">Agent</label>
                <select id="agent"><option value="">Inherit from session</option></select>
                <label for="prompt">Job prompt</label>
                <textarea id="prompt" placeholder="Persistent role and work instructions..." style="min-height:130px"></textarea>
                <div class="switch"><input type="checkbox" id="readOnly"><label for="readOnly" style="margin:0">Read only (metadata)</label></div>
                <div class="actionbar"><button class="danger" id="deleteBot" type="button">Delete bot</button><span class="msg" id="msg"></span><button class="ghost" id="reload">Reload</button><button class="primary" id="save">Save bot</button></div>
              </div>
              <div class="empty" id="empty" style="display:none">No active room. Use <code>room_create</code> in OpenCode first.</div>
            </div>
            <aside class="botcard" id="botcard"></aside>
          </div>
        </div>
      </section>
    </div>
  </div>
</div>
<button class="fab" id="fab">Rooms</button>
<script>

const $ = (id) => document.getElementById(id);
const TOKEN = new URLSearchParams(location.search).get("token") || "";
const headers = TOKEN ? { "x-room-token": TOKEN } : {};
const state = { rooms: [], room: "", member: "", filter: "all", reply: null, tab: "chat", detail: null, detailKey: "", options: { models: [], agents: [] }, optionsLoaded: false, stream: null, streamRoom: "", streamErrors: 0, pollTimer: null, sending: false };
const overlay = $("overlay");
function show() { overlay.classList.add("open"); void load(); startEvents(); }
function hide() { overlay.classList.remove("open"); stopEvents(); }
function currentRoom() { return state.rooms.find((room) => room.id === state.room); }
function currentMember() { return (currentRoom()?.members || []).find((member) => member.name === state.member); }
function fmtBytes(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + " MB";
  return (n / (1024 * 1024 * 1024)).toFixed(1) + " GB";
}
function fmtCost(value) {
  const number = Number(value);
  return Number.isFinite(number) ? "$" + number.toFixed(4) : "";
}
function fmtTokens(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "";
  return number >= 1000 ? (number / 1000).toFixed(1) + "k tok" : number + " tok";
}
function fmtTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
function fmtDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
}
function dayKey(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
}
function seenAgo(iso) {
  const seen = Date.parse(String(iso || ""));
  if (!Number.isFinite(seen)) return "";
  const seconds = Math.max(0, Math.floor((Date.now() - seen) / 1000));
  if (seconds < 60) return "now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + "m ago";
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + "h ago";
  return Math.floor(hours / 24) + "d ago";
}
function dayLabel(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  if (dayKey(iso) === dayKey(now.toISOString())) return "Today";
  const yesterday = new Date(now.getTime() - 86400000);
  if (dayKey(iso) === dayKey(yesterday.toISOString())) return "Yesterday";
  return date.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}
function initials(name) {
  const parts = String(name || "?").split(/[-_.\\s]+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts[0][0] + (parts[1]?.[0] || "")).toUpperCase();
}
function hue(name) {
  let value = 0;
  for (const char of String(name)) value = (value * 31 + char.charCodeAt(0)) % 360;
  return value;
}
function dots() {
  const span = document.createElement("span");
  span.className = "dots";
  span.append(document.createElement("i"), document.createElement("i"), document.createElement("i"));
  return span;
}
function workingNames() {
  const set = new Set();
  for (const task of state.detail?.tasks || []) {
    if (task.status === "in_progress" && task.assignee) set.add(task.assignee);
  }
  return set;
}
function fillChoice(id, items, value) {
  const select = $(id);
  select.replaceChildren();
  const inherit = document.createElement("option");
  inherit.value = ""; inherit.textContent = "Inherit from session";
  select.append(inherit);
  for (const item of items || []) {
    const option = document.createElement("option");
    option.value = item.value; option.textContent = item.label;
    select.append(option);
  }
  if (value && !(items || []).some((item) => item.value === value)) {
    const option = document.createElement("option");
    option.value = value; option.textContent = value;
    select.append(option);
  }
  select.value = value || "";
}
function renderChoices() {
  fillChoice("model", state.options.models, currentMember()?.model || "");
  fillChoice("agent", state.options.agents, currentMember()?.agent || "");
}
function fillMember(member) {
  if (!member) return;
  state.member = member.name;
  $("name").value = member.name;
  $("role").value = member.role || "";
  renderChoices();
  $("prompt").value = member.prompt || "";
  $("readOnly").checked = !!member.readOnly;
  $("msg").textContent = "";
  renderBotCard(member);
}
function renderBotCard(member) {
  const card = $("botcard");
  card.replaceChildren();
  if (!member) { card.textContent = "Select a bot."; return; }
  const h2 = document.createElement("h2"); h2.textContent = "Bot detail"; card.append(h2);
  const big = document.createElement("div"); big.className = "big";
  const av = document.createElement("span"); av.className = "avatar"; av.style.setProperty("--hue", String(hue(member.name))); av.textContent = initials(member.name);
  const name = document.createElement("span"); name.textContent = member.name;
  big.append(av, name); card.append(big);
  const kv = (label, value) => {
    const row = document.createElement("div"); row.className = "kv";
    const key = document.createElement("span"); key.textContent = label + ": ";
    const val = document.createElement("b"); val.textContent = value || "inherit";
    row.append(key, val); card.append(row);
  };
  kv("Role", member.role);
  kv("Model", member.model);
  kv("Agent", member.agent);
  kv("Read only", member.readOnly ? "yes" : "no");
  kv("Worktree", member.worktree?.directory || "shared room directory");
  if (member.usage) {
    kv(
      "Usage",
      fmtCost(member.usage.cost) + " · " + fmtTokens((member.usage.inputTokens || 0) + (member.usage.outputTokens || 0)),
    );
  }
  if (member.prompt) {
    const prompt = document.createElement("div"); prompt.className = "botprompt"; prompt.textContent = member.prompt; card.append(prompt);
  }
}
function renderRoomPicker() {
  const select = $("room");
  select.replaceChildren();
  for (const room of state.rooms) {
    const option = document.createElement("option");
    option.value = room.id; option.textContent = room.name;
    select.append(option);
  }
  if (!state.rooms.find((room) => room.id === state.room) && state.rooms[0]) state.room = state.rooms[0].id;
  if (!state.rooms.length) state.room = "";
  select.value = state.room;
}
function renderBots() {
  const room = currentRoom();
  const select = $("member");
  select.replaceChildren();
  for (const member of room?.members || []) {
    const option = document.createElement("option");
    option.value = member.name; option.textContent = member.name + " (" + member.role + ")";
    select.append(option);
  }
  if (!room?.members?.find((member) => member.name === state.member) && room?.members?.[0]) state.member = room.members[0].name;
  if (!room) state.member = "";
  select.value = state.member;
  const has = !!currentMember();
  $("editor").style.display = has ? "block" : "none";
  $("empty").style.display = state.rooms.length ? "none" : "block";
  if (has) fillMember(currentMember());
  else renderBotCard(null);
}
function renderRoomMeta(detail) {
  const wrap = $("roommeta");
  wrap.replaceChildren();
  if (!detail) return;
  const room = detail.room;
  const members = detail.members || [];
  const stats = detail.stats || {};
  const title = document.createElement("div"); title.className = "roomtitle";
  const name = document.createElement("span"); name.className = "roomname"; name.textContent = room.name;
  const id = document.createElement("code"); id.className = "roomid"; id.textContent = room.id;
  title.append(name, id); wrap.append(title);
  if (room.purpose) {
    const purpose = document.createElement("div"); purpose.className = "purpose"; purpose.textContent = room.purpose; wrap.append(purpose);
  }
  const line = document.createElement("div"); line.className = "metaline";
  const add = (label, value, code) => {
    const span = document.createElement("span");
    span.append(label + " ");
    const item = document.createElement(code ? "code" : "b"); item.textContent = value;
    span.append(item); line.append(span);
  };
  add("dir", room.directory || "—", true);
  add("members", String(members.length));
  add("messages", String(stats.messages?.total ?? room.counts?.messages ?? 0));
  add("tasks", String(detail.tasks?.length ?? room.counts?.tasks ?? 0));
  if (detail.memory?.length) add("memory", String(detail.memory.length));
  add("state", fmtBytes(stats.usage?.bytes) + " / " + fmtBytes(room.limits?.roomMaxBytes));
  add("disk free", fmtBytes(stats.disk?.freeBytes));
  if (detail.budget?.room && (detail.budget.room.costLimitUsd > 0 || detail.budget.room.tokenLimit > 0)) {
    const budget = detail.budget.room;
    add(
      "budget",
      (budget.costLimitUsd ? fmtCost(budget.costUsd) + " / " + fmtCost(budget.costLimitUsd) : "cost ∞") +
        " · " +
        (budget.tokenLimit ? fmtTokens(budget.tokens) + " / " + fmtTokens(budget.tokenLimit) : "tokens ∞") +
        (budget.exceeded ? " · EXCEEDED" : ""),
    );
  }
  wrap.append(line);

  if (room.planRequired || room.plan) {
    const box = document.createElement("div"); box.className = "planbox";
    const head = document.createElement("div"); head.className = "planhead";
    head.append(document.createTextNode("Plan"));
    if (room.plan) {
      const status = document.createElement("span");
      status.className = "planstatus " + room.plan.status;
      status.textContent = room.plan.status;
      head.append(status);
      head.append(document.createTextNode("by " + (room.plan.createdBy || "?") + (room.plan.decidedBy ? " / " + room.plan.decidedBy : "")));
    } else {
      head.append(document.createTextNode("required — not submitted"));
    }
    box.append(head);
    if (room.plan?.text) {
      const pre = document.createElement("div"); pre.className = "plantext"; pre.textContent = room.plan.text; box.append(pre);
    }
    if (room.plan?.feedback) {
      const feedback = document.createElement("div"); feedback.className = "plantext"; feedback.textContent = "Feedback: " + room.plan.feedback; box.append(feedback);
    }
    if (room.plan && room.plan.status === "draft" && room.status === "active") {
      const actions = document.createElement("div"); actions.className = "planactions";
      const approve = document.createElement("button"); approve.className = "primary"; approve.textContent = "Approve plan";
      approve.addEventListener("click", () => void decidePlan("approved"));
      const reject = document.createElement("button"); reject.className = "ghost"; reject.textContent = "Reject";
      reject.addEventListener("click", () => void decidePlan("rejected"));
      actions.append(approve, reject); box.append(actions);
    }
    wrap.append(box);
  }
}
function renderMembers(detail) {
  const wrap = $("members");
  wrap.replaceChildren();
  const working = workingNames();
  for (const member of detail.members || []) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "member" + ($("to").value === member.name ? " selected" : "");
    button.title = [
      member.prompt,
      member.activity,
      member.worktree?.directory ? "worktree: " + member.worktree.directory : "",
      member.usage ? "usage: " + fmtCost(member.usage.cost) + " · " + fmtTokens((member.usage.inputTokens || 0) + (member.usage.outputTokens || 0)) : "",
    ].filter(Boolean).join("\\n");
    const live = working.has(member.name) ? "working" : member.liveStatus || "unknown";
    const dot = document.createElement("span");
    dot.className = "statusdot" + (live === "working" ? " working" : live === "stale" ? " stale" : "");
    dot.title = live;
    const main = document.createElement("div"); main.className = "membermain";
    const name = document.createElement("div"); name.className = "membername"; name.textContent = member.name;
    const meta = document.createElement("div"); meta.className = "membermeta";
    const seen = seenAgo(member.lastSeenAt);
    const usage = member.usage
      ? fmtCost(member.usage.cost) + " · " + fmtTokens((member.usage.inputTokens || 0) + (member.usage.outputTokens || 0))
      : "";
    meta.textContent = [member.role, member.model || "inherit model", seen, member.worktree ? "worktree" : "", usage].filter(Boolean).join(" · ");
    main.append(name, meta);
    if (working.has(member.name)) main.append(dots());
    button.append(dot, main);
    button.addEventListener("click", () => {
      $("to").value = member.name;
      renderMembers(detail);
      $("text").focus();
    });
    wrap.append(button);
  }
}
function renderRecipients(detail) {
  const select = $("to");
  const previous = select.value;
  select.replaceChildren();
  const add = (value, label) => {
    const option = document.createElement("option");
    option.value = value; option.textContent = label;
    select.append(option);
  };
  add("room", "Room (all bots)");
  const hasLead = (detail.members || []).some((member) => member.role === "lead");
  if (hasLead) add("lead", "Lead");
  for (const member of detail.members || []) {
    if (member.role === "lead") continue;
    add(member.name, member.name + " (" + member.role + ")");
  }
  if (previous && [...select.options].some((option) => option.value === previous)) select.value = previous;
  else select.value = "room";
}
function renderFilter(detail) {
  const select = $("filter");
  const previous = state.filter;
  select.replaceChildren();
  const all = document.createElement("option");
  all.value = "all"; all.textContent = "All messages";
  select.append(all);
  if ((detail.messages || []).some((message) => message.from === "operator")) {
    const operator = document.createElement("option");
    operator.value = "operator"; operator.textContent = "From operator";
    select.append(operator);
  }
  for (const member of detail.members || []) {
    const option = document.createElement("option");
    option.value = member.name; option.textContent = "From " + member.name;
    select.append(option);
  }
  const exists = previous === "all" || previous === "operator" || (detail.members || []).some((member) => member.name === previous);
  state.filter = exists ? previous : "all";
  select.value = state.filter;
}
function renderReply() {
  const bar = $("replybar");
  bar.hidden = !state.reply;
  if (!state.reply) return;
  $("replylabel").textContent = "Replying to " + state.reply.from;
  $("replytext").textContent = state.reply.text;
}
function startReply(message) {
  state.reply = { id: message.id, from: message.from, text: message.text };
  renderReply();
  $("text").focus();
}
function renderMessages(detail, forceScroll) {
  const box = $("messages");
  const allMessages = detail.messages || [];
  const messages = state.filter === "all" ? allMessages : allMessages.filter((message) => message.from === state.filter);
  const key = state.filter + "|" + messages.map((message) => [message.id, message.deliveredAt || "", message.readAt || ""].join(":")).join("|");
  if (!forceScroll && key === state.detailKey) return;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 140;
  box.replaceChildren();
  if (!messages.length) {
    const empty = document.createElement("div"); empty.className = "chat-empty";
    empty.textContent = state.filter === "all"
      ? "No messages yet. Start the conversation below — messages are delivered to idle bots and saved in the room log."
      : "No messages from " + state.filter + " yet.";
    box.append(empty);
    state.detailKey = key;
    return;
  }
  let lastDay = "";
  for (const message of messages) {
    const currentDay = dayKey(message.at);
    if (currentDay && currentDay !== lastDay) {
      const sep = document.createElement("div"); sep.className = "daysep";
      const label = document.createElement("span"); label.textContent = dayLabel(message.at);
      sep.append(label); box.append(sep); lastDay = currentDay;
    }
    const row = document.createElement("div");
    row.className = "msgrow" + (message.from === "operator" ? " operator" : "");
    const avatar = document.createElement("div"); avatar.className = "avatar";
    avatar.style.setProperty("--hue", String(hue(message.from)));
    avatar.textContent = initials(message.from);
    const bubble = document.createElement("div"); bubble.className = "bubble";
    const head = document.createElement("div"); head.className = "msghead";
    const author = document.createElement("b"); author.textContent = message.from;
    const arrow = document.createElement("span"); arrow.className = "arrow"; arrow.textContent = "→";
    const target = document.createElement("span"); target.textContent = message.to === "room" || message.to === "*" ? "room" : message.to;
    const kind = document.createElement("span"); kind.className = "kind"; kind.textContent = message.kind || "chat";
    const time = document.createElement("time"); time.className = "msgtime"; time.textContent = fmtTime(message.at); time.title = message.at || "";
    head.append(author, arrow, target, kind, time);
    bubble.append(head);
    if (message.replyTo) {
      const original = allMessages.find((candidate) => candidate.id === message.replyTo);
      const quote = document.createElement("div"); quote.className = "replyquote";
      quote.textContent = "↪ " + (original ? original.from + ": " + original.text : "message " + message.replyTo);
      bubble.append(quote);
    }
    const text = document.createElement("div"); text.className = "msgtext"; text.textContent = message.text;
    const foot = document.createElement("div"); foot.className = "msgfoot";
    const meta = document.createElement("div"); meta.className = "msgmeta";
    const bits = [];
    bits.push(message.deliveredAt ? "delivered" : "queued");
    if (message.readAt) bits.push("read");
    if (message.taskId) bits.push("task " + message.taskId);
    if (message.attemptId) bits.push("attempt " + message.attemptId);
    meta.textContent = bits.join(" · ");
    const reply = document.createElement("button");
    reply.type = "button"; reply.className = "replybtn"; reply.textContent = "Reply";
    reply.title = "Quote this message";
    reply.addEventListener("click", () => startReply(message));
    foot.append(meta, reply);
    bubble.append(text, foot);
    row.append(avatar, bubble);
    box.append(row);
  }
  state.detailKey = key;
  if (forceScroll || nearBottom) box.scrollTop = box.scrollHeight;
}
function renderTasks(detail) {
  const wrap = $("tasks");
  wrap.replaceChildren();
  const tasks = detail?.tasks || [];
  const counts = tasks.reduce((result, task) => {
    result[task.status] = (result[task.status] || 0) + 1;
    return result;
  }, {});
  $("taskSummary").textContent = tasks.length ? tasks.length + " tasks · " + Object.entries(counts).map(([key, value]) => key + " " + value).join(" · ") : "No tasks yet";
  if (!tasks.length) {
    const empty = document.createElement("div"); empty.className = "chat-empty";
    empty.textContent = "The task board is empty. Add tasks from OpenCode with room_task_add.";
    wrap.append(empty); return;
  }
  for (const task of tasks) {
    const card = document.createElement("article"); card.className = "task";
    const head = document.createElement("div"); head.className = "taskhead";
    const status = document.createElement("span"); status.className = "taskstatus " + task.status; status.textContent = task.status.replace("_", " ");
    const title = document.createElement("div"); title.className = "tasktitle"; title.textContent = task.title;
    const priority = document.createElement("span"); priority.className = "priority " + task.priority; priority.textContent = task.priority || "medium";
    head.append(status, title, priority); card.append(head);
    const meta = document.createElement("div"); meta.className = "taskmeta";
    const bits = [];
    bits.push("assignee " + (task.assignee || "unassigned"));
    if (task.dependsOn?.length) bits.push("depends on " + task.dependsOn.join(", "));
    if (task.attempt) bits.push("attempt " + task.attempt);
    if (task.updatedAt) bits.push("updated " + fmtTime(task.updatedAt));
    meta.textContent = bits.join(" · "); card.append(meta);
    if (task.description) {
      const description = document.createElement("div"); description.className = "taskdesc"; description.textContent = task.description; card.append(description);
    }
    if (task.result || task.evidence) {
      const details = document.createElement("details"); details.className = "taskresult";
      const summary = document.createElement("summary"); summary.textContent = "Result / evidence";
      const pre = document.createElement("div"); pre.textContent = [task.result, task.evidence].filter(Boolean).join("\\n\\n");
      details.append(summary, pre); card.append(details);
    }
    wrap.append(card);
  }
}
function renderLive(detail) {
  const working = workingNames();
  const live = $("live");
  live.replaceChildren();
  if (!detail) return;
  if (detail.room.status !== "active") { live.textContent = "room closed"; return; }
  if (working.size) {
    live.append(document.createTextNode(working.size + " bot" + (working.size === 1 ? "" : "s") + " working"));
    live.append(dots());
  }
  const shown = state.filter === "all"
    ? (detail.messages?.length || 0)
    : (detail.messages || []).filter((message) => message.from === state.filter).length;
  $("chatheadline").textContent = "Conversation · " + shown + " shown";
}
function renderDetail(forceScroll) {
  const detail = state.detail;
  const badge = $("roomStatus");
  badge.className = "badge";
  if (!detail) {
    badge.textContent = "no room";
    $("chatCount").textContent = "0";
    $("taskCount").textContent = "0";
    $("roommeta").replaceChildren();
    $("members").replaceChildren();
    $("messages").replaceChildren();
    $("tasks").replaceChildren();
    $("live").replaceChildren();
    $("send").disabled = true;
    return;
  }
  badge.textContent = detail.room.status;
  badge.classList.add(detail.room.status === "active" ? "active" : "closed");
  $("chatCount").textContent = String(detail.stats?.messages?.total ?? detail.messages?.length ?? 0);
  $("taskCount").textContent = String(detail.tasks?.length ?? 0);
  $("send").disabled = detail.room.status !== "active";
  $("to").disabled = detail.room.status !== "active";
  $("text").disabled = detail.room.status !== "active";
  renderRoomMeta(detail);
  renderRecipients(detail);
  renderFilter(detail);
  renderMembers(detail);
  renderLive(detail);
  renderMessages(detail, forceScroll);
  renderTasks(detail);
  $("sub").textContent = "Live room chat, task board and bot configuration.";
}
function setTab(tab) {
  state.tab = tab;
  for (const button of document.querySelectorAll(".tab")) {
    const selected = button.dataset.tab === tab;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-selected", selected ? "true" : "false");
  }
  $("tab-chat").hidden = tab !== "chat";
  $("tab-tasks").hidden = tab !== "tasks";
  $("tab-bots").hidden = tab !== "bots";
  if (tab !== "bots" && state.room) void loadDetail({ silent: true, forceScroll: tab === "chat" });
}
function stopEvents() {
  if (state.stream) {
    state.stream.close();
    state.stream = null;
    state.streamRoom = "";
  }
  state.streamErrors = 0;
  if (state.pollTimer) clearInterval(state.pollTimer);
  state.pollTimer = null;
}

function startPolling() {
  if (state.pollTimer) clearInterval(state.pollTimer);
  state.pollTimer = setInterval(() => {
    if (!overlay.classList.contains("open") || state.tab === "bots") return;
    void loadDetail({ silent: true }).catch(() => {});
  }, 5000);
}

function startEvents() {
  if (!overlay.classList.contains("open") || state.tab === "bots" || !state.room) {
    stopEvents();
    return;
  }
  if (state.stream && state.streamRoom === state.room) return;
  stopEvents();
  if (typeof EventSource === "undefined") {
    startPolling();
    return;
  }
  const base = "/api/events?room=" + encodeURIComponent(state.room) + "&limit=250";
  const url = TOKEN ? base + "&token=" + encodeURIComponent(TOKEN) : base;
  const stream = new EventSource(url);
  state.stream = stream;
  state.streamRoom = state.room;
  stream.addEventListener("room", (event) => {
    if (state.stream !== stream || state.streamRoom !== state.room) return;
    state.streamErrors = 0;
    try {
      state.detail = JSON.parse(event.data);
      renderDetail(false);
    } catch { /* ignore malformed frame */ }
  });
  stream.addEventListener("error", () => {
    if (state.stream !== stream) return;
    state.streamErrors += 1;
    if (state.streamErrors >= 3) {
      stream.close();
      state.stream = null;
      state.streamRoom = "";
      startPolling();
    }
  });
}
function renderSpawnChoices() {
  const model = $("spawnModel").value;
  const agent = $("spawnAgent").value;
  fillChoice("spawnModel", state.options.models, model);
  fillChoice("spawnAgent", state.options.agents, agent);
}
async function openNewRoom() {
  const form = $("newRoomForm");
  form.hidden = !form.hidden;
  if (form.hidden) return;
  $("newRoomMsg").textContent = "Loading sessions…";
  try {
    const response = await fetch("/api/sessions", { cache: "no-store", headers });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "load failed");
    const select = $("sessionSelect");
    select.replaceChildren();
    for (const session of data.sessions || []) {
      const option = document.createElement("option");
      option.value = session.id;
      option.textContent = session.title || session.id;
      select.append(option);
    }
    $("newRoomMsg").textContent = data.sessions?.length ? "" : "No sessions available.";
    if (data.sessions?.length) $("newRoomName").focus();
  } catch (error) {
    $("newRoomMsg").textContent = "Load failed: " + error;
  }
}
async function createRoomFromSession() {
  const sessionID = $("sessionSelect").value;
  const name = $("newRoomName").value.trim();
  if (!sessionID || !name) { $("newRoomMsg").textContent = "Session and name are required."; return; }
  $("newRoomMsg").textContent = "Creating…";
  try {
    const response = await fetch("/api/rooms/create", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ sessionID, name }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "create failed");
    $("newRoomForm").hidden = true;
    $("newRoomMsg").textContent = "";
    await load(false);
    state.room = data.room.id;
    renderRoomPicker();
    await loadDetail({ forceScroll: true });
    startEvents();
  } catch (error) {
    $("newRoomMsg").textContent = "Create failed: " + error;
  }
}
async function createBot() {
  if (!state.room) return;
  const name = $("spawnName").value.trim();
  if (!name) { $("spawnMsg").textContent = "Name is required."; $("spawnName").focus(); return; }
  $("spawnMsg").textContent = "Creating…";
  $("spawnCreate").disabled = true;
  try {
    const response = await fetch("/api/bots", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({
        room: state.room,
        name,
        role: $("spawnRole").value.trim() || undefined,
        model: $("spawnModel").value || undefined,
        agent: $("spawnAgent").value || undefined,
        prompt: $("spawnPrompt").value.trim() || undefined,
        model_tier: $("spawnTier").value || undefined,
        worktree: $("spawnWorktree").checked,
      }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "create failed");
    $("spawnMsg").textContent = "Created " + data.member + ".";
    $("spawnName").value = "";
    $("spawnPrompt").value = "";
    await load(false);
    state.member = data.member || state.member;
    renderBots();
    await loadDetail({ forceScroll: true });
  } catch (error) {
    $("spawnMsg").textContent = "Create failed: " + error;
  } finally {
    $("spawnCreate").disabled = false;
  }
}
async function loadOptions() {
  if (state.optionsLoaded) return;
  try {
    const response = await fetch("/api/options", { cache: "no-store", headers });
    if (response.ok) state.options = await response.json();
    state.optionsLoaded = true;
    renderSpawnChoices();
  } catch { /* keep inherited options */ }
}
async function load(clearMessage = true) {
  if (clearMessage) $("msg").textContent = "";
  try {
    await loadOptions();
    const response = await fetch("/api/rooms", { cache: "no-store", headers });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "load failed");
    state.rooms = data.rooms || [];
    renderRoomPicker();
    renderBots();
    if (!state.room) {
      state.detail = null; state.detailKey = ""; renderDetail();
      stopEvents();
      return;
    }
    await loadDetail({ silent: true, forceScroll: true });
    startEvents();
  } catch (error) {
    $("msg").textContent = "Load failed: " + error;
  }
}
async function loadDetail({ silent = false, forceScroll = false } = {}) {
  if (!state.room) return;
  const wanted = state.room;
  try {
    const response = await fetch("/api/room?room=" + encodeURIComponent(wanted) + "&limit=250", { cache: "no-store", headers });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "load failed");
    if (state.room !== wanted || data.room?.id !== wanted) return;
    state.detail = data;
    renderDetail(forceScroll);
  } catch (error) {
    if (!silent) $("sendmsg").textContent = "Load failed: " + error;
  }
}
async function decidePlan(decision) {
  if (!state.room) return;
  $("sendmsg").textContent = decision === "approved" ? "Approving plan…" : "Rejecting plan…";
  try {
    const response = await fetch("/api/plan", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ room: state.room, decision, feedback: "" }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "plan update failed");
    $("sendmsg").textContent = "Plan " + data.plan.status + ".";
    await loadDetail({ forceScroll: false });
  } catch (error) {
    $("sendmsg").textContent = "Plan update failed: " + error;
  }
}
async function deleteBot() {
  if (!state.room || !state.member) return;
  if (!confirm('Remove bot "' + state.member + '" from this room?')) return;
  $("msg").textContent = "Deleting...";
  try {
    const response = await fetch("/api/bots/remove", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ room: state.room, name: state.member }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "delete failed");
    $("msg").textContent = "Deleted.";
    state.member = "";
    await load(false);
    await loadDetail({ forceScroll: true });
  } catch (error) {
    $("msg").textContent = "Delete failed: " + error;
  }
}
async function save() {
  const member = currentMember();
  if (!state.room || !member) return;
  $("msg").textContent = "Saving...";
  try {
    const response = await fetch("/api/rooms/update", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({
        room: state.room,
        name: state.member,
        newName: $("name").value !== state.member ? $("name").value : undefined,
        role: $("role").value || undefined,
        model: $("model").value || undefined,
        agent: $("agent").value || undefined,
        prompt: $("prompt").value,
        readOnly: $("readOnly").checked,
      }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "save failed");
    state.member = data.member || state.member;
    await load(false);
    await loadDetail({ forceScroll: true });
    $("msg").textContent = "Saved.";
  } catch (error) {
    $("msg").textContent = "Save failed: " + error;
  }
}
async function send() {
  if (state.sending) return;
  const text = $("text").value.trim();
  if (!state.room || !text) return;
  state.sending = true;
  $("send").disabled = true;
  $("sendmsg").textContent = "Sending…";
  try {
    const response = await fetch("/api/messages", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({
        room: state.room,
        to: $("to").value || "room",
        text,
        reply_to: state.reply?.id || undefined,
      }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "send failed");
    $("text").value = "";
    state.reply = null;
    renderReply();
    const delivery = data.delivery || {};
    $("sendmsg").textContent = delivery.delivered ? "Sent · delivered to " + delivery.delivered : "Sent · queued for delivery";
    await loadDetail({ forceScroll: true });
  } catch (error) {
    $("sendmsg").textContent = "Send failed: " + error;
  } finally {
    state.sending = false;
    $("send").disabled = state.detail?.room?.status !== "active";
  }
}
$("fab").addEventListener("click", show);
$("close").addEventListener("click", hide);
overlay.addEventListener("click", (event) => { if (event.target === overlay) hide(); });
$("reload").addEventListener("click", () => void load());
$("save").addEventListener("click", () => void save());
$("deleteBot").addEventListener("click", () => void deleteBot());
$("send").addEventListener("click", () => void send());
$("replycancel").addEventListener("click", () => { state.reply = null; renderReply(); });
$("text").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void send(); }
});
for (const button of document.querySelectorAll(".tab")) {
  button.addEventListener("click", () => setTab(button.dataset.tab));
}
$("filter").addEventListener("change", () => {
  state.filter = $("filter").value;
  state.detailKey = "";
  if (state.detail) {
    renderMessages(state.detail, true);
    renderLive(state.detail);
  }
});
$("room").addEventListener("change", () => {
  state.room = $("room").value;
  state.member = "";
  state.filter = "all";
  state.reply = null;
  renderReply();
  state.detail = null;
  state.detailKey = "";
  stopEvents();
  renderBots();
  void loadDetail({ forceScroll: true }).then(() => startEvents()).catch(() => {});
});
$("member").addEventListener("change", () => { state.member = $("member").value; fillMember(currentMember()); });
$("newRoomToggle").addEventListener("click", () => void openNewRoom());
$("newRoomCancel").addEventListener("click", () => { $("newRoomForm").hidden = true; });
$("createRoomBtn").addEventListener("click", () => void createRoomFromSession());
$("spawnToggle").addEventListener("click", () => {
  const form = $("spawnForm");
  form.hidden = !form.hidden;
  if (!form.hidden) $("spawnName").focus();
});
$("spawnCancel").addEventListener("click", () => { $("spawnForm").hidden = true; $("spawnMsg").textContent = ""; });
$("spawnCreate").addEventListener("click", () => void createBot());
</script>
</body>
</html>`
}
