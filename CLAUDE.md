# payable

Web UI lives in web/ (Vite + React, built by pnpm web:build, shipped to Vercel by scripts/web/vercel-output.sh). UI work owns web/, DESIGN.md and CLAUDE.md only.

## Visual rules

- Always read @DESIGN.md before generating any UI.
- Do not invent colours, fonts, radii, or spacing outside DESIGN.md. Add new tokens to DESIGN.md first, in its existing format, with a computed contrast ratio if the token carries text.
- Use semantic tokens (`{colors.accent}`, `{rounded.control}`, etc.), never raw hex, in components.
- Run `uicraft gate --cwd web` and the tasteskill inspector before calling UI done. Every value on screen is live data from lib/ or the chain, never invented.
