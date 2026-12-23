export const essentialWidgetStyles = String.raw`
:root {
    color-scheme:light;
    --paper:#fff; --ink:#192136; --muted:#596479; --line:#e4e8f0; --wash:#f3f5f9;
    --brand:#4455aa; --tint:#eef1ff; --bar:#9eadeb;
    --warn:#855107; --warm:#fff4da; --down:#af3341; --pink:#ffedf0;
}
:root[data-theme=dark] {
    color-scheme:dark;
    --paper:#1c1e25; --ink:#f2f4fc; --muted:#b4bdce; --line:#383e4d; --wash:#292e39;
    --brand:#afbbff; --tint:#2e3556; --bar:#6477bc;
    --warn:#f9ce87; --warm:#40311f; --down:#ff9da7; --pink:#4c2732;
}
* { box-sizing:border-box }
body { margin:0; color:var(--ink); background:var(--paper); font:14px/1.4 system-ui,sans-serif;
    font-variant-numeric:tabular-nums; overflow-wrap:anywhere }
main { padding:18px 22px 20px; max-width:860px; margin:auto }
header,.pair,.bar-label,.axis,.pager,.focus,.difference,.arrows { display:flex; align-items:center; gap:8px }
header { color:var(--brand); font-size:13px; letter-spacing:-.02em; margin-bottom:16px }
header svg { border-radius:4px; flex:none }
#context { margin-left:auto; color:var(--muted); font-size:12px; letter-spacing:0; text-align:right }
h1,p { margin:0 }
h1 { font-size:21px; line-height:1.24; font-weight:680; letter-spacing:-.035em }
.period { font-size:13px; color:var(--muted); margin:4px 0 16px }
.muted,.caption,.axis,.empty { font-size:12px; color:var(--muted) }
.caption { margin-top:12px }
.empty { padding:18px 0; font-size:14px }
.notice { padding:8px 11px; border-radius:8px; background:var(--warm); color:var(--warn); font-size:13px; margin:0 0 12px }
button { cursor:pointer; font:inherit; border:0; background:none; color:inherit; border-radius:8px; padding:0; touch-action:manipulation }
button:focus-visible { outline:2px solid var(--brand); outline-offset:2px }
button:disabled { opacity:.35; cursor:default }
.switch { display:inline-flex; gap:3px; flex-wrap:wrap }
.switch button { min-height:33px; line-height:1.3; font-weight:560; border:1px solid var(--line); padding:6px 10px;
    color:var(--muted); font-size:12px; border-radius:18px }
.switch button:hover, .pager button:hover, .arrows button:hover { background:var(--wash); color:var(--ink) }
.switch button[aria-pressed=true] { border-color:var(--brand); color:var(--paper); background:var(--brand) }
.nav { margin-bottom:7px }
.stats { display:grid; grid-template-columns:1.35fr .75fr 1fr; align-items:baseline; gap:14px;
    margin:6px 0 18px; border-radius:14px; padding:16px; background:var(--tint) }
.metric { min-width:0 }
.metric strong { display:block; font-size:20px; line-height:1.2; margin-top:4px; letter-spacing:-.035em }
.hero strong { font-size:clamp(23px,5vw,29px); color:var(--brand) }
.pair,.axis,.bar-label,.focus { justify-content:space-between }
.pair { font-size:13px; border-bottom:1px solid var(--line); padding:11px 0; color:var(--muted) }
.pair strong,.bar-label strong { color:var(--ink); text-align:right; font-weight:610 }
.pair:last-child { border:0 }
.bar-row { margin-top:14px }
.bar-label { align-items:baseline; margin-bottom:6px; font-size:13px }
.track { position:relative; border-radius:5px; background:var(--wash); height:8px }
.track div { position:absolute; height:100%; border-radius:inherit }
.track .origin { background:var(--muted); height:12px; top:-2px; width:1px; border-radius:0 }
.positive { background:var(--brand) }
.negative { background:var(--down) }
.secondary { background:var(--bar) }
.difference,.focus { padding:10px 0 4px }
.difference { align-items:flex-end; gap:12px }
.delta { font-size:14px; background:var(--tint); color:var(--brand); padding:4px 9px; font-weight:630; border-radius:8px }
.comparison .track { height:13px }
.pager { justify-content:center }
.pager:not(:empty) { margin-top:16px }
.pager button,.arrows button { font:22px/1 system-ui,sans-serif; width:34px; height:34px; border:1px solid var(--line) }
.graph { display:grid; grid-template-columns:auto minmax(0,1fr); gap:9px; margin-top:17px }
.axis { grid-column:2 }
.scale { display:grid; color:var(--muted); font-size:11px; position:relative }
.scale span { grid-area:1/1; position:relative; text-align:right; align-self:end; transform:translateY(50%) }
.plot { display:flex; position:relative; height:148px; gap:clamp(1px,0.6vw,5px);
    background:linear-gradient(to bottom, var(--line) 1px,transparent 1px) 0 0/100% 25% }
.plot button { flex:1; position:relative; min-width:0; border-radius:2px }
.plot button:only-of-type { max-width:110px; margin:auto; height:100% }
.plot button div { position:absolute; width:100%; min-height:2px; border-radius:4px 4px 0 0 }
.plot .positive { background:var(--bar) }
.plot .negative { border-radius:0 0 4px 4px; opacity:.72 }
.plot button[aria-pressed=true] .positive,.plot button:hover .positive { background:var(--brand) }
.plot button[aria-pressed=true] .negative { opacity:1 }
.plot button[aria-pressed=true] { box-shadow:0 3px var(--ink) }
.plot .missing { border-top:2px dashed var(--muted); background:var(--paper) }
.baseline { position:absolute; width:100%; height:1px; background:var(--muted) }
table { width:100%; border-spacing:0; table-layout:fixed; font-size:13px }
th,td { text-align:right; padding:10px 0 10px 5px; border-bottom:1px solid var(--line) }
th { color:var(--muted); font-size:12px; font-weight:510 }
td:first-child, th:first-child { padding-left:0; text-align:left; width:47% }
.stocks th:first-child { width:46% }
tr:last-child td { border-bottom:0 }
.product { display:flex; flex-wrap:wrap; gap:4px 7px; align-items:center }
.badge { display:inline-block; font-size:11px; font-weight:600; border-radius:5px; padding:2px 6px; color:var(--muted); background:var(--wash) }
.out { color:var(--down); background:var(--pink) }
.low,.check_stock { color:var(--warn); background:var(--warm) }
.at_threshold { color:var(--brand); background:var(--tint) }
@media (max-width:500px) {
    main { padding:14px }
    header { margin-bottom:13px }
    .stats { grid-template-columns:.75fr 1.25fr; gap:11px; padding:13px }
    .stats .hero { grid-column:1/-1 }
    .switch button { padding:6px 9px; min-height:34px }
    .metric strong { font-size:18px }
    .hero strong { font-size:24px }
    .plot { height:125px }
    .stocks th:first-child { width:43% }
    .product { flex-direction:column; align-items:flex-start }
    .stocks td { padding-top:7px; padding-bottom:7px }
}
`;
