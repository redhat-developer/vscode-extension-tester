// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import starlightLinksValidator from 'starlight-links-validator';
import starlightLlmsTxt from 'starlight-llms-txt';

// https://astro.build/config
export default defineConfig({
  site: 'https://redhat-developer.github.io',
  base: '/vscode-extension-tester',
  integrations: [
    starlight({
      title: 'ExTester',
      logo: {
        src: './src/assets/logo.png',
        alt: 'ExTester',
      },
      favicon: '/favicon.png',
      social: [
        {
          icon: 'github',
          label: 'GitHub',
          href: 'https://github.com/redhat-developer/vscode-extension-tester',
        },
      ],
      editLink: {
        baseUrl: 'https://github.com/redhat-developer/vscode-extension-tester/edit/main/docs-site/',
      },
      head: [
        {
          // open external links in a new tab, site-wide (content, header, edit link, cards)
          tag: 'script',
          content:
            "document.addEventListener('click',function(e){var a=e.target&&e.target.closest&&e.target.closest('a[href]');if(a&&/^https?:/.test(a.href)&&a.host!==location.host){a.target='_blank';a.rel='noopener noreferrer';}},true);",
        },
      ],
      plugins: [
        starlightLinksValidator(),
        // llms.txt, llms-full.txt and llms-small.txt for AI coding agents, see https://llmstxt.org/
        starlightLlmsTxt({
          projectName: 'ExTester (vscode-extension-tester)',
          description:
            'ExTester is a UI testing framework for Visual Studio Code extensions. It downloads VS Code and a matching ChromeDriver, installs the extension under test, and runs Mocha tests that drive the real VS Code UI through Selenium WebDriver and typed page objects.',
          details: [
            'Packages: `vscode-extension-tester` (the `extest` CLI and the `ExTester` API, which re-exports the page objects), `@redhat-developer/page-objects` (page objects for VS Code UI parts) and `@redhat-developer/locators` (selectors for each supported VS Code version).',
            '',
            'When writing tests:',
            '',
            '- Import page objects and helpers such as `VSBrowser`, `Workbench`, `EditorView` and `By` from `vscode-extension-tester`.',
            '- Tests run in a Node.js process outside the VS Code extension host, so the `vscode` API is not available in them; interact with VS Code through the UI and page objects.',
            '- UI operations are asynchronous: await every page object call and raise the Mocha timeout well above its 2 second default.',
            '- Only call methods that the page object reference documents; do not guess API names.',
          ].join('\n'),
          promote: ['index*', 'getting-started/**'],
          // drop the hidden "Section titled …" heading anchors from every output
          customSelectors: { all: ['.sl-anchor-link'] },
          customSets: [
            {
              label: 'Getting started and guides',
              description: 'installing ExTester, writing and configuring tests, debugging, coverage, screenshots and the ExTester Runner extension',
              paths: ['getting-started/**', 'guides/**'],
            },
            {
              label: 'Page Object Reference',
              description: 'every page object class for VS Code UI parts, with its methods and usage examples',
              paths: ['objects/**'],
            },
          ],
          optionalLinks: [
            {
              label: 'Example project',
              url: 'https://github.com/redhat-developer/vscode-extension-tester-example',
              description: 'a complete extension tested with ExTester',
            },
            {
              label: 'Known issues',
              url: 'https://github.com/redhat-developer/vscode-extension-tester/blob/main/KNOWN_ISSUES.md',
              description: 'platform caveats and common problems',
            },
          ],
        }),
      ],
      sidebar: [
        {
          label: 'Getting Started',
          items: [
            'getting-started/installation',
            'getting-started/supported-versions',
            'getting-started/extester-and-vscode-test-cli',
            'getting-started/writing-simple-tests',
            'getting-started/opening-files-and-folders',
          ],
        },
        {
          label: 'Guides',
          items: [
            'guides/test-setup',
            'guides/typescript-tests',
            'guides/mocha-configuration',
            'guides/global-setup-and-teardown',
            'guides/debugging-tests',
            'guides/code-coverage',
            'guides/locale-testing',
            'guides/hidden-window',
            'guides/window-size',
            'guides/taking-screenshots',
            'guides/failure-reports',
            'guides/custom-page-objects',
            'guides/github-actions',
            'guides/automated-version-updates',
            'guides/extester-runner',
          ],
        },
        {
          label: 'Page Object Reference',
          items: [
            'objects',
            { label: 'Activity Bar', items: [{ autogenerate: { directory: 'objects/activity-bar' } }] },
            { label: 'Bottom Bar', items: [{ autogenerate: { directory: 'objects/bottom-bar' } }] },
            { label: 'Dialogs', items: [{ autogenerate: { directory: 'objects/dialogs' } }] },
            { label: 'Editor', items: [{ autogenerate: { directory: 'objects/editor' } }] },
            { label: 'Menu', items: [{ autogenerate: { directory: 'objects/menu' } }] },
            { label: 'Side Bar', items: [{ autogenerate: { directory: 'objects/side-bar' } }] },
            { label: 'Status Bar', items: [{ autogenerate: { directory: 'objects/status-bar' } }] },
            { label: 'Title Bar', items: [{ autogenerate: { directory: 'objects/title-bar' } }] },
            { label: 'Workbench', items: [{ autogenerate: { directory: 'objects/workbench' } }] },
          ],
        },
      ],
    }),
  ],
});
