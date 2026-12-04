# Feedback fb-3k2q8m
Branch feature/greeting · /home/user/markdown · 5 threads awaiting you

Reply: zero feedback reply fb-3k2q8m <thread> -m "<what you did>" [--resolve | --wontfix]

## Thread 1 · open · code/main.go:7
```go
	fmt.Println("hello from zero") // go-search-token
```
**user** · 2026-11-10 09:12 UTC
Keep the greeting in a constant so the CLI and tests share it.

## Thread 5 · open · screenshot · `http://localhost:5173/settings?tab=billing&session=REDACTED#plan`
Page: `Settings · Acme` · viewport 1440×900 CSS px at 2× · scrolled 0,1320 · dark scheme
Localhost: the reviewer's machine, not this one; the port may not reach the project
Region: image 96,96 420×96 of 612×288 · CSS 605,320 210×48 · document 605,1640
Element (page's hint, unverified): button `Save changes` · `main form > button[data-testid="save"]`
Path: `main › form.settings › div.actions › button.btn.btn-primary`
Component: `SettingsForm › Card › Button` · source `src/settings/SettingsForm.tsx:42`
Classes: `btn btn-primary`
Attributes: `type=submit` `data-testid=save`
Styles (computed): `color: rgb(255, 255, 255)` `background-color: rgb(50, 93, 200)` `font-size: 14px` `padding: 8px 16px`
Nearby text: `Cancel`
Code at: 4e1d8c2b7a9f0e3d5c6b1a2f8e7d9c0b3a4f5e6d
Screenshot: zero feedback attachment fb-3k2q8m at-7hq2mx4kpa [--crop -o region.png]

**user** · 2026-11-12 14:02 UTC
Save overlaps the card edge at 1440 px. Keep it inside the card padding.

## Thread 6 · resolved · screenshot (not stored)
Page: none (pasted image)
Region: image 300,200 240×60 of 1280×720
Code at: 4e1d8c2b7a9f0e3d5c6b1a2f8e7d9c0b3a4f5e6d
Screenshot: not stored (dropped for the storage budget, or its file is missing); the region and page facts above still apply

**user** · 2026-11-18 10:00 UTC
This empty state has no call to action.

**agent (claude)** · 2026-11-18 10:20 UTC · resolved
Added a "New project" button to the empty state.
Image: not stored (dropped for the storage budget, or its file is missing)

## Thread 7 · open · screenshot · `http://127.0.0.1:3000/docs/getting-started`
Page: ``Docs `beta` · **Acme**`` · viewport 1280×800 CSS px at 1.25× · scrolled 0,240
Localhost: this machine, where the project is; the URL opens as written
Region: image 61,73 301×51 of 500×200 · CSS 369,298 241×41 · document 369,538
Element (page's hint, unverified): a (link) `Getting started` · `nav a[href="/docs/getting-started"]`
Code at: 4e1d8c2b7a9f0e3d5c6b1a2f8e7d9c0b3a4f5e6d
Screenshot: zero feedback attachment fb-3k2q8m at-d5k2w7n3qe [--crop -o region.png]

**user** · 2026-11-19 09:10 UTC
The active link loses its focus ring at 125% zoom.

## Thread 8 · open · screenshot
Page: none (pasted image)
Region: image 120,80 360×140 of 800×500
Code at: 4e1d8c2b7a9f0e3d5c6b1a2f8e7d9c0b3a4f5e6d
Screenshot: zero feedback attachment fb-3k2q8m at-m4p6r2t5vx [--crop -o region.png]

**user** · 2026-11-19 09:30 UTC
The chart legend covers the axis labels here.

## Thread 9 · open · screenshot · `https://acme.example/pricing`
Page: `Pricing · Acme` · viewport 1280×800 CSS px at 1× · scrolled 0,0 · light scheme
External page: a site not served from this project; the repository, branch, and commit may not apply
Region: image 840,260 320×180 of 1280×800 · CSS 840,260 320×180 · document 840,260
Screenshot: zero feedback attachment fb-3k2q8m at-q7w3e5r2ty [--crop -o region.png]

**user** · 2026-11-20 08:15 UTC
Match this pricing table's column layout on our plans page.
