import { defineConfig } from 'vocs/config'
import { install, links, site } from './src/landing/links'

const description =
  'The code viewer for the agentic era. Read what your agents changed, comment on the line or the page, and get the fix back in the same place.'

// The landing page is React, so its Markdown twin for agents is written here.
const landingMarkdown = `# Zero

${description}

\`\`\`sh
${install}
\`\`\`

For macOS and Linux. [CLI only and other options](${links.quickStart})

- [Review changes](${links.review}): every worktree in one window, as a single diff.
- [Comment on code](${links.codeFeedback}): your agent reads the thread, changes the code, and replies beside it.
- [Comment on a web page](${links.browserFeedback})
- [Walkthroughs](${links.walkthroughs})
- [Connect your agent](${links.agents})
- [Work remotely](${links.remote})`

export default defineConfig({
  title: 'Zero',
  description,
  baseUrl: site,
  renderStrategy: 'full-static',
  accentColor: 'light-dark(#325dc8, #74ade8)',
  iconUrl: '/favicon.svg',
  logoUrl: { light: '/logo-light.svg', dark: '/logo-dark.svg' },
  // Absolute, because link crawlers need it.
  ogImageUrl: `${site}/og.png`,
  head: {
    // Vocs adds <base href={baseUrl}>, which loads every asset from the live site, also on localhost and previews.
    base: false,
    link: [
      { rel: 'icon', href: '/favicon.ico', sizes: '32x32' },
      { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
    ],
    meta: {
      themeColor: [
        { content: '#ffffff', media: '(prefers-color-scheme: light)' },
        { content: '#272b32', media: '(prefers-color-scheme: dark)' },
      ],
    },
  },
  // The host clones without history, so git has no real dates.
  sitemap: { include: (path) => path !== '/404', lastmod: false },
  markdown: {
    output: {
      components: [
        { module: './src/landing/Landing.tsx', export: 'Landing', render: () => landingMarkdown },
        { module: './src/landing/AppShot.tsx', export: 'AppShot', render: () => '' },
        { module: './src/docs/GuideDemo.tsx', export: 'GuideDemo', render: () => '' },
      ],
    },
  },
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
