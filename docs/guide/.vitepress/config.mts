import { defineConfig } from 'vitepress'

// https://vitepress.dev/reference/site-config
export default defineConfig({
  title: "BGC Viewer",
  description: "Interactive documentation and component demos for BGC Viewer",
  // Use /bgc-viewer/ for GitHub Pages deployment, / for local preview
  base: process.env.VITEPRESS_BASE || '/',
  
  // Ignore dead links for localhost URLs and external links during build
  ignoreDeadLinks: [
    // Ignore localhost links (development servers)
    /^https?:\/\/localhost/,
    // Ignore configuration.md which doesn't exist yet
    /\.\/configuration$/,
    // Ignore API index link
    /\.\.\/api\/index$/,
  ],
  
  themeConfig: {
    // https://vitepress.dev/reference/default-theme-config
    nav: [
      { text: 'Home', link: '/' },
      { text: 'Guide', link: '/guide/introduction' },
      { text: 'Components', link: '/components/track-viewer' },
      { text: 'API Reference', link: '/api/overview' }
    ],

    sidebar: [
      {
        text: 'Guide',
        items: [
          { text: 'Introduction', link: '/guide/introduction' },
          { text: 'Quick Start', link: '/guide/quick-start' },
          { text: 'Developer Setup', link: '/guide/dev-setup' },
          { text: 'Data Sources & Formats', link: '/guide/data-sources' },
          { text: 'Connecting to an API', link: '/guide/api-connection' },
          { text: 'Searching', link: '/guide/search' }
        ]
      },
      {
        text: 'Components',
        items: [
          { text: 'Web Components', link: '/components/web-components' },
          { text: 'Track Viewer', link: '/components/track-viewer' }
        ]
      },
      {
        text: 'Examples',
        items: [
          { text: 'Basic Usage', link: '/examples/basic' },
          { text: 'Interactive Demo', link: '/examples/interactive' }
        ]
      },
      {
        text: 'REST API',
        items: [
          { text: 'Overview', link: '/api/overview' },
          { text: 'Data Loading', link: '/api/data-loading' },
          { text: 'Records & Features', link: '/api/records' },
          { text: 'Database', link: '/api/database' },
          { text: 'Region Search', link: '/api/search' },
          { text: 'File System (Local)', link: '/api/filesystem' }
        ]
      },
      {
        text: 'Development',
        items: [
          { text: 'Database schema', link: '/development/database-schema' },
          { text: 'Search index', link: '/development/search-index' },
        ]
      }
    ],

    socialLinks: [
      { icon: 'github', link: 'https://github.com/medema-group/bgc-viewer' }
    ],

    footer: {
      message: 'Released under the MIT License.',
      copyright: 'Copyright © 2026 BGC Viewer Contributors'
    }
  },

  vite: {
    resolve: {
      alias: {
        '@': '/src'
      }
    }
  }
})
