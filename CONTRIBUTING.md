# Contributing Guide

First of all, **Welcome!** :wave: and thank you for your interest in contributing to our UI testing framework.

## Feedback

### Issues

Have you a **question**? Have you found a **problem** 🚫 you would like to see fixed? Is there something you would like to see improved or **features** 🚀 added?

Then we'd like to hear from you. Hop on to the [issue tracker](../../issues) and create an issue. If you would **check if a similar issue already exists** beforehand, it would be much appreciated :heart:.

If you happen to find an **existing issue or a pull request** that interests you, feel free to **comment** or upvote :+1: / downvote :-1: to give us your opinion (**we do prefer comments over votes**).

## Code, Building, Testing and Pull Requests

If submitting issues just doesn't cut it for you, we are always happy to see code contributions. Here are a few steps to get your code in as fast as possible:

### Get the Code

The first step is to fork this repository and clone your new fork. We also recommend adding the upstream as a new remote so you can easily get updates.

```shell
git clone https://github.com/<your user name>/vscode-extension-tester
cd vscode-extension-tester
git remote add upstream https://github.com/redhat-developer/vscode-extension-tester
```

### Build It

Now that you have the code, you will need to build the project. First, we need to install all modules dependencies:

```bash
npm install
```

The repository requires **npm 11.2 or newer** (Node.js 24 and later ship with it). The `package-lock.json` is generated with npm 11, and older npm versions resolve the `overrides` differently and would rewrite it, so npm refuses to run in this repository with an older version (`EBADDEVENGINES`). If you are on Node.js 22, upgrade npm first:

```bash
npm install -g npm@11
```

### Test It

**When you make a change, make sure the tests are passing**. In the `tests/test-project` directory there is a dummy VS Code extension we use to test the framework itself.

For that, you can use the following script and launch the tests:

```bash
npm run test:build
```

If you are adding a new feature, be sure to **write new tests** for it. If you navigate to the `tests/test-project/src/test` folder, you will find a test file structure that mirrors the source files. Put your new test into the appropriate existing file, or create a new one that follows the same structure.

### Coverage

Two workflows measure coverage, and neither needs the tests to pass: V8 writes its coverage data when a process exits, so failed tests still count for the code they ran.

- **Framework coverage** (the `📊 Framework Coverage` job in [Main CI](../../actions/workflows/main.yml)): the ubuntu cells of every suite job collect V8 coverage of the ExTester runner process while the UI tests run, and one final job merges them into a report of how much of `packages/*` the tests exercise. The numbers are in that job's summary; the HTML and lcov report is the `framework-coverage` artifact. It is informational only and not part of the status check.
- **Sample-extension coverage** (the [Code Coverage](../../actions/workflows/coverage.yml) workflow): runs `extest --coverage` against `tests/test-project` nightly and on demand, as a smoke test of the coverage feature itself. It fails only when no report is produced.

The framework report is configured in `.github/c8-framework.json`. **Do not add a `.c8rc*` or `.nycrc*` file to the repository root**: `extest --coverage` discovers such files by walking up from the directory it runs in, so a root file would silently reconfigure the sample-extension report.

### Documentation

User documentation lives in `docs-site/` and is published to the [documentation site](https://redhat-developer.github.io/vscode-extension-tester/). Update the relevant page in the same pull request as a behaviour or API change.

The root `README.md` is also the README of the `vscode-extension-tester` npm package: `packages/extester/README.md` is generated from it by the package `build` script and is not tracked in git, so edit the root file only.

#### Writing a blog post

The documentation site has a [blog](https://redhat-developer.github.io/vscode-extension-tester/blog/) for release announcements, deep dives and tips, built with [starlight-blog](https://starlight-blog-docs.vercel.app/). To publish a post, open a pull request that adds a Markdown file to `docs-site/src/content/docs/blog/`; the file name becomes the URL (`blog/my-post.md` is published at `/blog/my-post/`). A post needs at least a `title` and a `date`:

```md
---
title: Testing webviews with ExTester
date: 2026-12-08
authors: djelinek
tags: [webviews, tips]
excerpt: A short summary shown in the post list.
---

Post content in Markdown.
```

`authors` refers to an entry in the `authors` map of the `starlightBlog` plugin in `docs-site/astro.config.mjs`: add yourself there in your first post, or give the author inline as `authors: { name: 'Jane Doe', url: 'https://github.com/janedoe' }`. Link to documentation pages with site paths such as `/vscode-extension-tester/guides/hidden-window/`, so the link validator can check them. Run `npm run dev` in `docs-site/` to preview the post at http://localhost:4321/vscode-extension-tester/blog/.

### Pull Requests

Having made and tested your changes, we recommend committing them into a new branch:

```shell
git checkout -b <my-new-branch>
git add <changed files>
git commit -m <type>(optional scope): <description> # see https://www.conventionalcommits.org/en/v1.0.0/#summary
git push origin <my-new-branch>
```

Now the changes are in a new branch in your fork, you can submit a new pull request. **If your pull request is intended to fix an issue in the tracker, make sure to link the two together**.

Lastly, a pull request check on [Github Actions](../../actions) is going to kick in whenever a change is pushed. **Please make sure it ends up green**. Otherwise it might need a change on your part. Or maybe it also needs a change on our part - in that case opening a [new issue](../../issues) is the best way to go.

## Automated VS Code Version Updates

ExTester automatically maintains support for the latest 3 stable VS Code releases. See [Automated Version Updates](https://redhat-developer.github.io/vscode-extension-tester/guides/automated-version-updates/) for full details.

### For Maintainers

When the automated workflow creates a version update PR:

1. **Review the PR** - Check which versions are being updated
2. **Wait for CI** - Tests run automatically against all 3 versions
3. **Check test results** - Look for any failures or breaking changes
4. **Merge if green** - If all tests pass, merge the PR
5. **Consider release** - Decide if a new release is needed

**Manual trigger**: You can manually run the [Update VS Code Version Window](../../actions/workflows/update-vscode-versions.yml) workflow if needed.

## Release new ExTester version

- [ ] Check all related PR's were merged and the `Main CI` is green

1. Run the [🚀 Publish ExTester](../../actions/workflows/auto-release.yml) workflow from `main` with the new versions of the packages to release.
   - it bumps the versions, commits `chore(release): Publish X.Y.Z`, publishes to npm, pushes the `vX.Y.Z` tags and creates the GitHub release with generated notes
   - use the dry-run option first to check the changelog

### Post publish tasks

- [ ] Close published version [milestone](../../milestones) and update ExTester [project board](../../projects/41/views/3)
- Update [vscode-extension-tester-example](https://github.com/redhat-developer/vscode-extension-tester-example) project
  - [ ] Merge PR's opened by Dependabot
  - [ ] Check Main CI build is green
- _(optional)_ Spread a message about new release using IM tools, mailing lists and social media

## Release new ExTester Runner version

- [ ] Check all related PR's were merged and the `Main CI` is green

1. Run the [🚀 Publish ExTester Runner](../../actions/workflows/runner-publish.yaml) workflow from `main`.
   - leave `version` empty to release the current `X.Y.Z-SNAPSHOT` version without `-SNAPSHOT`, or type another version
   - leave `next_version` empty to continue with the next minor `-SNAPSHOT` version
   - the workflow releases the current tip of `main`: it commits `chore(extester-runner): release X.Y.Z`, tags `runner-vX.Y.Z`, commits the next `-SNAPSHOT` version, pushes both commits and the tag, publishes to the VS Code Marketplace and Open VSX and creates the GitHub release with the VSIX
   - use the dry-run option to check the changelog and the VSIX without pushing or publishing anything
2. If a publish step failed after the push, start a new run with `version` set to that release. It publishes the existing tag again and skips the targets that already have it. A run with an empty `version` is refused then, because there are no Runner changes since that tag.
3. If the push was rejected because `main` moved during the run, start a new run (or use **Re-run all jobs**): it releases the new tip of `main`.

## DCO

**By contributing to this project you agree to the Developer Certificate of Origin (DCO)**. This document was created by the Linux Kernel community and is a simple statement that you, as a contributor, have the legal right to make the contribution.

See the [DCO](DCO) file for the details.
