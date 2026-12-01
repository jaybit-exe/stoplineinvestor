#!/usr/bin/env python3
"""Renders /news/rule-changes/ (index.html + feed.xml) from site/news/rule-changes/changes.json.

Usage (from the repo root):  python3 tools/build_rule_changes.py
The generator only renders human-reviewed JSON. It never fetches anything and never creates entries.
Page chrome (head icons/fonts, header, ticker, aside, footer) is taken from site/news/index.html so the page matches the news section.
"""
import html, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE_DIR = os.path.join(ROOT, "site")
DATA = os.path.join(SITE_DIR, "news", "rule-changes", "changes.json")
OUT = os.path.join(SITE_DIR, "news", "rule-changes")
ORIGIN = "https://stoplineinvestor.org"
PATH = "/news/rule-changes/"
URL = ORIGIN + PATH
TITLE = "Futures Prop Firm Rule Changes (2026): Before, After, and the Math"
H1 = "Futures Prop Firm Rule Changes (2026)"
DESC = ("A dated log of rule changes at six futures prop firms, quoted from each firm\u2019s own help page, "
        "with the dollar and MES/MNQ-point impact. Confirm the current rule on the firm\u2019s page before you trade.")
esc = lambda s: html.escape(str(s), quote=True)
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

def d_long(iso):
    y, m, d = (int(x) for x in iso.split("-"))
    return "%s %d, %d" % (MONTHS[m - 1], d, y)

def jd(o):
    return json.dumps(o, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")

data = json.load(open(DATA, encoding="utf-8"))
page = data["page"]
events = sorted(data["events"], key=lambda e: e["sort_date"], reverse=True)
by_event = {}
for c in data["changes"]:
    by_event.setdefault(c["event_id"], []).append(c)
ev_by_id = {e["event_id"]: e for e in data["events"]}

# ---- chrome from the live news index ------------------------------------------------------------------------------------
tpl = open(os.path.join(SITE_DIR, "news", "index.html"), encoding="utf-8").read()
HEAD_CHROME = re.search(r'(<link rel="icon".*?<link rel="stylesheet" href="https://fonts[^>]*>)', tpl, re.S).group(1)
BODY_OPEN = re.search(r'<body[^>]*>(?:<a class="skip"[^>]*>[^<]*</a>)?', tpl).group(0)
HEADER = re.search(r'<header class="top">.*?</header>', tpl, re.S).group(0)
TAPE = re.search(r'<div class="tape" id="tape">.*?</div></div>\s*(?=<noscript>)', tpl, re.S).group(0)
NOSCRIPT = re.search(r'<noscript>.*?</noscript>', tpl, re.S).group(0)
TAIL = tpl[tpl.index("<footer>"):]
ASIDE = re.search(r'<aside>.*?</aside>', tpl, re.S).group(0)
assert 'href="/news/" class="on"' in HEADER
if "/news/rule-changes/" not in ASIDE:
    ASIDE = ASIDE.replace('<a href="/news/calendar/">Weekly economic calendar</a>',
                          '<a href="/news/calendar/">Weekly economic calendar</a><a href="/news/rule-changes/">Rule-change log</a>', 1)
    assert "/news/rule-changes/" in ASIDE

STATUS = {"confirmed": ("rule", "Confirmed change"), "documentation": ("new", "Documentation change"), "rename": ("cal", "Rename")}

def quote_li(q):
    arch = ' <span class="fine">(Internet Archive capture of the firm\u2019s page)</span>' if q.get("archived") else ""
    return ('<li><q>%s</q><br><span class="fine">%s</span> <span class="fine">Source: <a href="%s" rel="noopener" target="_blank">%s</a>, read %s.%s</span></li>'
            % (esc(q["text"]), esc(q["gloss"]), esc(q["url"]), esc(q["source_label"]), esc(q["read"]), arch))

def impact_table(imp):
    rows = ""
    for r in imp["rows"]:
        rows += ("<tr><td>%s</td><td>%s</td><td>%s</td><td>%s</td><td>%s</td></tr>"
                 % (esc(r["label"]), esc(r["dollars"]), esc(r["mes"]), esc(r["mnq"]), esc(r["es"])))
    return ('<div class="tw"><table><thead><tr><th>Case</th><th>Dollars</th><th>MES ($5 a point)</th><th>MNQ ($2 a point)</th><th>ES ($50 a point)</th></tr></thead><tbody>%s</tbody></table></div>' % rows)

def entry_html(c):
    tag, tag_label = STATUS[c["status"]]
    rel = c.get("related", {})
    links = []
    ev = ev_by_id[c["event_id"]]
    if ev.get("news_post"): links.append('<a href="%s">Stopline write-up</a>' % esc(ev["news_post"]))
    if ev.get("guide"): links.append('<a href="%s">Stopline rules guide</a>' % esc(ev["guide"]))
    if rel.get("preset"): links.append('<a href="%s">Calculator preset</a>' % esc(rel["preset"]))
    if rel.get("legacy_preset"): links.append('<a href="%s">Legacy preset</a>' % esc(rel["legacy_preset"]))
    srcs = "".join('<li><a href="%s" rel="noopener" target="_blank">%s</a> <span class="fine">(%s)</span></li>'
                   % (esc(s["url"]), esc(s["label"]), esc("last edited " + s["edited"] if "updated" not in s["edited"] else s["edited"])) for s in c["official_sources"])
    imp = c["impact"]
    notes = "".join("<li>%s</li>" % esc(n) for n in c.get("notes", []))
    disagree = "".join("<li>%s</li>" % esc(n) for n in c.get("disagreements", []))
    extra = '<p>%s</p>' % esc(imp["extra"]) if imp.get("extra") else ""
    return (
        '<article class="rcentry" id="%s" data-firm="%s" data-status="%s">'
        '<h3>%s</h3><div class="nmeta"><span class="ntag %s">%s</span><span>%s</span><span>Checked %s</span></div>'
        '<dl class="rcmeta"><dt>Plan</dt><dd>%s</dd><dt>Who is affected</dt><dd>%s</dd></dl>'
        '<div class="rcba"><div><h4>Before: %s</h4><ul class="rcq">%s</ul></div><div><h4>After: %s</h4><ul class="rcq">%s</ul></div></div>'
        '<h4>Impact at %s</h4><p>%s</p>%s%s'
        '<p><b>Best-day room:</b> %s</p>%s%s'
        '<p class="fine"><b>Official pages:</b></p><ul class="srcs">%s</ul>'
        '<p class="fine">%s</p></article>'
        % (esc(c["id"]), esc(c["firm"]), esc(c["status"]), esc(c["field_label"]), tag, esc(tag_label),
           esc(ev["date_label"]), d_long(c["date_checked"]), esc(c["plan"]), esc(c["who_affected"]),
           esc(c["old_value"]), "".join(quote_li(q) for q in c["old_quotes"]),
           esc(c["new_value"]), "".join(quote_li(q) for q in c["new_quotes"]),
           esc(imp["size"]), esc(imp["summary"]), impact_table(imp), extra,
           esc(imp["best_day_room"]),
           ('<p class="fine"><b>Notes:</b></p><ul>%s</ul>' % notes) if notes else "",
           ('<p class="fine"><b>Where official pages disagree:</b></p><ul>%s</ul>' % disagree) if disagree else "",
           srcs, " &middot; ".join(links)))

groups = ""
for ev in events:
    rows = by_event.get(ev["event_id"], [])
    if not rows: continue
    note = ev.get("date_of_change_note", "")
    groups += ('<section class="card prose rcgroup" data-firms="%s"><h2>%s</h2><p class="rcdate"><b>Date of change (%s):</b> %s</p><p class="fine">%s</p>%s</section>'
               % (esc("|".join(sorted({r["firm"] for r in rows}))), esc(ev["title"]), esc(ev["date_of_change_precision"]),
                  esc(ev["date_label"]), esc(note), "".join(entry_html(r) for r in rows)))

firms = sorted({c["firm"] for c in data["changes"]})
statuses = [("confirmed", "Confirmed"), ("documentation", "Documentation"), ("rename", "Rename")]
chips = ('<div class="rcfilter" id="rcfilter" hidden><span class="fine">Filter:</span> <button type="button" class="chip on" data-kind="all" data-val="">All</button>'
         + "".join('<button type="button" class="chip" data-kind="firm" data-val="%s">%s</button>' % (esc(f), esc(f)) for f in firms)
         + "".join('<button type="button" class="chip" data-kind="status" data-val="%s">%s</button>' % (v, l) for v, l in statuses) + '</div>')

checked = ('<section class="card prose"><p class="checked">Last checked against each firm\u2019s own help page on %s. Firms scoped: %s. Firms change rules, so confirm on the firm\u2019s page before you trade. '
           'Stopline is not affiliated with any firm listed. This log is educational information, not financial advice, and it names no firm as better or worse.</p>'
           '<h2>How to read the impact numbers</h2><ul>'
           '<li><b>One contract by default.</b> Every row says its size. Point values are MES $5, MNQ $2, ES $50 per point, and the division is shown on each row.</li>'
           '<li><b>The inputs are the firm\u2019s; the arithmetic is ours.</b> We use only values the firm states. Where a firm gives no value or no date, the row says so instead of filling it in.</li>'
           '<li><b>Dates.</b> \u201cOfficial\u201d means the firm\u2019s own page states the date. \u201cBounded\u201d means it does not, so we give the window the firm\u2019s pages and Internet Archive captures support. We do not guess a date.</li>'
           '<li><b>Quotes are short and verbatim</b> from the firm\u2019s page, or from an Internet Archive capture of it when the old wording is no longer live.</li></ul></section>'
           % (d_long(page["last_checked"]), esc(", ".join(page["firms_in_scope"]))))

sources_html = ('<section class="card prose"><h2>Sources and corrections</h2><p>Each row links the firm\u2019s own page and gives the date we last opened it. Stopline does not copy articles. '
                'Spot an error or a newer version? <a href="/contact/">Tell us</a> and we will check it and fix it, with a note on the page. '
                'New rows are added after review; old quotes are never silently rewritten.</p>'
                '<p class="t"><a href="/prop-firm-rules-comparison/"><b>Compare all firms\u2019 rules</b></a> &nbsp; <a href="/prop-drawdown/"><b>Trailing drawdown calculator</b></a> &nbsp; '
                '<a href="/prop-consistency/"><b>Consistency calculator</b></a> &nbsp; <a href="/prop-target/"><b>Profit target pace</b></a> &nbsp; '
                '<a href="/news/rule-changes/feed.xml"><b>RSS feed</b></a></p></section>')

main = ('<main><div class="crumbs" role="navigation" aria-label="Breadcrumb"><a href="/news/">News</a> <span aria-hidden="true">/</span> <span>Rule changes</span></div>'
        '<h1>%s</h1><p class="lead">A dated log of rule changes at futures prop firms. Each row quotes the firm\u2019s old and new wording, links the firm\u2019s own page, and works out the impact in dollars and in MES and MNQ points.</p>'
        % esc(H1) + checked + chips + groups + sources_html +
        '<p class="t"><a href="/news/"><b>Back to all news</b></a> &nbsp; <a href="/news/calendar/"><b>This week\u2019s economic calendar</b></a></p></main>')

# ---- schema ------------------------------------------------------------------------------------------------------------
items = []
pos = 0
for ev in events:
    for c in by_event.get(ev["event_id"], []):
        pos += 1
        item = {"@type": "CreativeWork", "@id": "%s#%s" % (URL, c["id"]), "name": "%s: %s (%s \u2192 %s)" % (c["firm"], c["field_label"], c["old_value"], c["new_value"]),
                "url": "%s#%s" % (URL, c["id"]), "citation": [s["url"] for s in c["official_sources"]]}
        if ev.get("date_of_change"):
            item["datePublished"] = ev["date_of_change"]
        items.append({"@type": "ListItem", "position": pos, "item": item})
ld = [
    jd({"@context": "https://schema.org", "@type": "CollectionPage", "name": TITLE, "url": URL, "description": DESC,
        "dateModified": page["last_modified"], "inLanguage": "en-US", "isPartOf": {"@type": "WebSite", "name": "Stopline", "url": ORIGIN}}),
    jd({"@context": "https://schema.org", "@type": "ItemList", "name": H1, "itemListOrder": "https://schema.org/ItemListOrderDescending",
        "numberOfItems": len(items), "itemListElement": items}),
    jd({"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": 1, "name": "Home", "item": ORIGIN + "/"},
        {"@type": "ListItem", "position": 2, "name": "News", "item": ORIGIN + "/news/"},
        {"@type": "ListItem", "position": 3, "name": "Rule changes", "item": URL}]}),
]
og_title = H1
head = ('<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
        "<script>if('IntersectionObserver'in window&&!matchMedia('(prefers-reduced-motion: reduce)').matches)document.documentElement.classList.add('js')</script>"
        '<title>%s | Stopline</title><meta name="description" content="%s"><link rel="canonical" href="%s">\n'
        '<meta property="og:title" content="%s"><meta property="og:description" content="%s"><meta property="og:type" content="website"><meta property="og:url" content="%s">'
        '<meta property="og:image" content="%s/assets/og.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">'
        '<meta property="og:image:alt" content="Stopline: free risk calculators and prop firm rule tools"><meta property="og:site_name" content="Stopline"><meta name="twitter:card" content="summary_large_image">\n'
        '%s<link rel="stylesheet" href="/assets/style.css"><link rel="stylesheet" href="/assets/news.css"><link rel="stylesheet" href="/assets/rule-changes.css">'
        '<link rel="alternate" type="application/rss+xml" title="Stopline News" href="/news/feed.xml">'
        '<link rel="alternate" type="application/rss+xml" title="Stopline Rule-Change Log" href="/news/rule-changes/feed.xml">%s</head>\n'
        % (esc(TITLE), esc(DESC), URL, esc(og_title), esc(DESC), URL, ORIGIN, HEAD_CHROME,
           "".join('<script type="application/ld+json">%s</script>' % j for j in ld)))
body = (BODY_OPEN + '\n' + HEADER + "\n" + TAPE + "\n" + NOSCRIPT +
        '<div class="wrap" id="app"><div class="layout">' + main + ASIDE + '</div></div>\n' + TAIL)
body = body.replace('<script src="/assets/app.js" defer></script>', '<script src="/assets/app.js" defer></script>\n<script src="/assets/rule-changes.js" defer></script>', 1)
assert "rule-changes.js" in body
open(os.path.join(OUT, "index.html"), "w", encoding="utf-8").write(head + body)

# ---- RSS ---------------------------------------------------------------------------------------------------------------
def rfc822(iso):
    import datetime as dt
    d = dt.date.fromisoformat(iso)
    return dt.datetime(d.year, d.month, d.day, 9, 0).strftime("%a, %d %b %Y %H:%M:%S -0500")
rss_items = ""
for ev in events:
    for c in by_event.get(ev["event_id"], []):
        guid = "%s#%s" % (URL, c["id"])
        pub = ev.get("date_of_change") or page["last_checked"]
        desc = "%s: %s changed from %s to %s. %s Impact at %s: %s Checked %s against the firm\u2019s own page." % (
            c["firm"], c["field_label"], c["old_value"], c["new_value"], ev["date_label"] + ".", c["impact"]["size"], c["impact"]["summary"], d_long(c["date_checked"]))
        rss_items += ("<item><title>%s</title><link>%s</link><guid isPermaLink=\"true\">%s</guid><pubDate>%s</pubDate><category>%s</category><description>%s</description></item>\n"
                      % (esc("%s: %s" % (c["firm"], c["field_label"])), esc(guid), esc(guid), rfc822(pub), esc(STATUS[c["status"]][1]), esc(desc)))
rss = ('<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>Stopline Rule-Change Log</title><link>%s</link>'
       '<atom:link href="%s/news/rule-changes/feed.xml" rel="self" type="application/rss+xml"/><description>Dated futures prop firm rule changes, quoted from the firms\u2019 own pages, with the dollar and point impact.</description>'
       '<language>en-us</language><lastBuildDate>%s</lastBuildDate>\n%s</channel></rss>\n') % (URL, ORIGIN, rfc822(page["last_modified"]), rss_items)
open(os.path.join(OUT, "feed.xml"), "w", encoding="utf-8").write(rss)
print("rendered %d entries in %d groups" % (len(data["changes"]), len([e for e in events if by_event.get(e['event_id'])])))
