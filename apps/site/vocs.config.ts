import { defineConfig } from 'vocs/config'

export default defineConfig({
  title: 'Zero',
  description:
    'The code viewer for the agentic era. Read what your agents changed, comment on the line or the page, and get the fix back in the same place.',
  renderStrategy: 'full-static',
  accentColor: 'light-dark(#325dc8, #74ade8)',
  iconUrl: '/favicon.svg',
  logoUrl: { light: '/logo-light.svg', dark: '/logo-dark.svg' },
  // Absolute, because link crawlers need it. `baseUrl` would also load every asset from the live site.
  ogImageUrl: 'https://zero.hoplabs.dev/og.png',
  sidebar: [
    {
      text: 'Start',
      items: [
        { text: 'Introduction', link: '/docs' },
        { text: 'Quick start', link: '/docs/getting-started' },
      ],
    },
    {
      text: 'Guides',
      items: [
        { text: 'Explore code', link: '/docs/explore' },
        { text: 'Review changes', link: '/docs/review' },
        { text: 'Comment on code', link: '/docs/code-feedback' },
        { text: 'Comment on a web page', link: '/docs/browser-feedback' },
        { text: 'Walkthroughs', link: '/docs/walkthroughs' },
        { text: 'Connect your agent', link: '/docs/agents' },
        { text: 'Work remotely', link: '/docs/remote' },
      ],
    },
    {
      text: 'Reference',
      items: [
        { text: 'Commands', link: '/docs/cli' },
        { text: 'Desktop app', link: '/docs/desktop' },
        { text: 'Security', link: '/docs/security' },
        { text: 'Limits', link: '/docs/limits' },
      ],
    },
  ],
  topNav: [{ text: 'GitHub', link: 'https://github.com/flexdinesh/zero' }],
  editLink: {
    link: 'https://github.com/flexdinesh/zero/edit/main/apps/site/src/pages/:path',
    text: 'Edit this page on GitHub',
  },
})
