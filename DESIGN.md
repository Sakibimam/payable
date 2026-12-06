---
version: alpha
name: Payable
description: Forest stage, lime action, heavy grotesk. Derived from the wise system (heavy display, lime on deep green, sage surfaces) with Inter and Wise Sans replaced by Schibsted Grotesk, because Inter is banned and Wise Sans is proprietary.
source: ~/.config/design-md/designs/wise.md

colors:
  primary: "#9fe870"
  stage: "#163300"
  stage-soft: "#1f4400"
  accent: "#9fe870"
  accent-active: "#cdffad"
  on-accent: "#0e0f0c"
  ink: "#0e0f0c"
  body: "#454745"
  mute: "#5c5e5b"
  canvas: "#ffffff"
  canvas-soft: "#e8ebe6"
  on-stage: "#ffffff"
  on-stage-mute: "#c5edab"
  positive: "#2ead4b"
  positive-deep: "#054d28"
  warning: "#ffd11a"
  warning-deep: "#4a3b1c"
  negative: "#d03238"
  negative-deep: "#a72027"
  negative-bg: "#320707"
  edge: "#d3d8cf"
  soft-deep: "#dde1d9"

typography:
  display-xl: { fontFamily: "Schibsted Grotesk", fontSize: "66px", fontWeight: 900, lineHeight: 0.95, letterSpacing: "-0.035em" }
  display-md: { fontFamily: "Schibsted Grotesk", fontSize: "68px", fontWeight: 900, lineHeight: 0.98, letterSpacing: "-0.03em" }
  title: { fontFamily: "Schibsted Grotesk", fontSize: "28px", fontWeight: 800, lineHeight: 1.1, letterSpacing: "-0.02em" }
  figure: { fontFamily: "Schibsted Grotesk", fontSize: "44px", fontWeight: 900, lineHeight: 1, letterSpacing: "-0.03em" }
  body: { fontFamily: "Schibsted Grotesk", fontSize: "18px", fontWeight: 400, lineHeight: 1.5 }
  ui: { fontFamily: "Schibsted Grotesk", fontSize: "16px", fontWeight: 600, lineHeight: 1.4 }
  ui-small: { fontFamily: "Schibsted Grotesk", fontSize: "14px", fontWeight: 500, lineHeight: 1.4 }
  code: { fontFamily: "JetBrains Mono", fontSize: "14px", fontWeight: 500, lineHeight: 1.4 }

rounded:
  control: 9999px
  panel: 24px
  fragment: 12px
  small: 8px

spacing: { xs: 4px, sm: 8px, md: 16px, lg: 24px, xl: 40px, 2xl: 80px, 3xl: 160px }
margins: 40px desktop, 20px phone, equal both sides

motion:
  ease: cubic-bezier(.2,.7,.2,1)
  enter: 520ms, rise 24px, stagger 80ms
  press: 120ms scale .98
  reduced: content stays, travel and clip drop
---

# Payable design

**Direction.** The product performs (tasteskill v2, seed 718476696). The first screen is a working transfer slip: the agent sends USDC, the payee's ENSIP-31 record decides what arrives. Every picture on the page is a live fragment of the product at true size, built in HTML, reading Sepolia.

**Idea.** On this page the payee's published payment-preference record becomes the receiving side of a transfer calculator. Competitor test: Yodl and ENS402 describe a rate; none of them put the record bytes between the two amounts.

**Ground and stage.** Canvas white, ink #0e0f0c. One flat stage in forest #163300 carries the live fragments; lime #9fe870 is the action and the selected state, nothing else. Surfaces step by tone (#e8ebe6), never by line or shadow. Status uses the semantic set only: positive for instant, warning for held, negative for refused.

**Type.** Display sizes are fluid in CSS (display-xl clamp(48px, 4.6vw, 66px), display-md clamp(36px, 4.4vw, 68px)); the values above are the desktop maxima. Tabular figures apply to table cells only, because the face widens decimal points under tnum. Schibsted Grotesk for everything, weight 900 for display with tracking -0.03em and leading under 1, 18px body, 13 to 15px inside fragments. JetBrains Mono appears only inside code (record bytes, hashes). No uppercase display.

**Components.** Buttons: pill, one fill, lime on stage and ink on white. Fragments carry data-ui and keep their own 1px borders at 12px radius. Tiles are 24px radius, tone steps only. Tables are real tables with tabular figures and truncated hashes with a link. The agent fleet is a stack of full-width tonal rows (soft for a linked agent, soft-deep for a pruned one, negative-bg for a refused one) with the ENSIP-25 link shown as two canvas rows, name to registry and registry to name. The preference agent is a data-ui fragment on a forest band, goal, balance and record side by side.

**Pictures.** The product fragments are the main imagery. Three found archival pictures of the payee's own world (bills of exchange: written orders to pay a named person) sit in the evidence board and beside the ledger, cropped square-cornered inside 24px tiles, each captioned and credited in the footer. They are never presented as the product. Lime marks actions and the selected state only; status uses the semantic greens, ambers and reds.

**Do not.** Inter, gradients, shadows at rest, eyebrows, index numbers, hairline dividers, icon cards, tracked caps, invented numbers, logos we do not have.

**Real data only.** Every figure comes from the Sepolia reads already in lib/ (balance, remainingToday, the ENS record, the Uniswap quote, the held queue, the ledger). A pending read shows a loading state, a failed read shows its error.
