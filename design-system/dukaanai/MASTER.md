# DukaanAI design system

## Direction

Use a calm, confident operations dashboard for Pakistani shop owners. Keep WhatsApp as the primary business workflow and the dashboard as a clear, optional place to review records. Prioritize scan speed, plain language, visible financial context, and reliable states over decorative complexity.

## Pro Max research

- Product type: internal SaaS business dashboard.
- Search match: App Shell pattern with sidebar, filterable tables, KPI strip, and detail panel; compact dashboard density (8/10); balanced variation (5/10); subtle motion (3/10).
- RTL check: Bento Box Grid was a verified full-RTL style match. Use its modular cards and mirrorable grid behavior without introducing asymmetric reading-direction patterns.
- Product-specific search: the local catalog returned no exact small-shopkeeper dashboard match. The palette below adapts the verified finance/dashboard guidance to DukaanAI's established green brand and intended everyday shop use.
- React guidance: use controlled forms and accessible role/label queries. Keep the server API as the source of truth.

## Visual foundations

- Layout: evergreen sidebar, compact utility header, page title and primary action, four KPI cards, then a two-column working area and full-width transaction history.
- Canvas: warm light neutral, with white data panels and one-pixel borders. Use low-contrast shadows sparingly.
- Brand: deep forest green for navigation and primary actions; clear jade for positive emphasis; amber and red reserved for attention and errors.
- Type: system sans stack for dependable offline rendering. Use clear hierarchy, 14–16px body text, and tabular figures for money and quantities.
- Density: 8px rhythm for controls and rows, 16px panel gaps, 24px page sections. Give tables room to scan and collapse them to cards or horizontal scroll on small screens.
- Shape: 14px panel corners, 10px controls, pill status labels. Keep card geometry consistent.
- Motion: short opacity and color transitions only. Respect reduced-motion preferences.
- Direction: dashboard labels remain English in this version; use logical CSS properties and keep quantities, currency, and identifiers readable when surrounding text is RTL.

## Tokens

See tokens.css for CSS custom properties. Every component should use these semantic tokens rather than local color values.

## Components and behavior

- App shell: collapsible sidebar on small screens, visible active navigation, persistent business identity, and clear service status.
- KPI card: label, actual database value, short explanation, and a small restrained semantic icon.
- Data table: explicit headings, right-aligned amounts, visible status text, responsive overflow, and a useful empty state.
- Forms: visible labels, inline errors/notices, controlled inputs, disabled submit state, and confirmation after successful save.
- Destructive correction: require a reason and explain that the original financial record remains in history.
- Voice demo: label simulated voice transcripts as transcripts; do not imply that a browser recording or real audio was sent.
- Privacy: authenticated conversation log with an explicit transcript visibility control.
- Theme: offer light and dark themes and persist the owner's choice locally.
- Accessibility: keyboard-operable navigation, visible focus rings, accessible icon names, semantic landmarks, contrast at least 4.5:1 for ordinary text, and reduced-motion support.

## Avoid

- Fake trend percentages or demo values in production views.
- Play controls that do not play audio.
- Low-contrast gray copy, emoji icons, dense miniature typography, and gratuitous charts.
- Hiding financial status behind color alone.
- Unlabeled icon-only actions or hover-only functionality.

## Responsive checkpoints

- 375px: single-column KPI and content cards, no clipped controls, mobile navigation drawer.
- 768px: compact sidebar and two-column cards where content permits.
- 1024px: full app shell with 2-column primary content.
- 1440px: max-width content canvas and four KPI columns.
