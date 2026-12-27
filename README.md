# Notion Clipper
Not to be confused with the shitty ass official [Notion Web Clipper](https://www.notion.com/web-clipper). I can't log in to it after notion.so became notion.com.

Saves clean, readable copies of web pages into a Notion database. Pages are parsed locally with
[Defuddle](https://github.com/kepano/defuddle), the parser behind the Obsidian web clipper. Data goes
only to Notion's API.

## Install

In Firefox 142 or later, open the
[latest release](https://github.com/kungpaogao/firefox-notion-web-clipper/releases/latest) and click the
`.xpi` file. It is signed by Mozilla and updates itself.

## Set up

1. Create a Notion token:
   - **Only pages you pick:** create a
     [developer connection](https://app.notion.com/developers/connections) and set its Content access.
   - **Full access:** create a [personal access token](https://www.notion.so/developers/tokens) with
     the "Notion API" capability.
2. Open the extension's settings, paste the token and press Connect.
3. Pick a default database and check which page details fill each property.

The token is stored unencrypted in this Firefox profile and is not synced.

## Use

Click the toolbar button or press Alt+Shift+N. Edit anything, then Save (Cmd/Ctrl+Enter). If text is
selected on the page, only the selection is clipped; untick "Selection only" for the whole page.

The fields are the selected database's properties, read from Notion each time the popup opens.
Properties the clipper can't write (relations, people, formulas and other computed ones) are left out.
After adding a new database in Notion, press Refresh databases in settings.

## Develop

Requires Node and [pnpm](https://pnpm.io/installation).

```sh
pnpm install
pnpm start     # build and open Firefox Developer Edition with the extension loaded
pnpm dev       # rebuild on change
pnpm check     # typecheck, tests, lint
pnpm package   # build dist/ and zip it into web-ext-artifacts/
```

To try a build in your own Firefox, go to `about:debugging#/runtime/this-firefox` > Load Temporary
Add-on and pick `dist/manifest.json`. It is removed when Firefox restarts.

| File | Role |
| --- | --- |
| `src/content.ts`, `src/lib/extract.ts` | Extract the page; injected only when you click the button |
| `src/lib/markdown.ts` | HTML to Notion-flavored Markdown |
| `src/popup.ts`, `src/settings.ts` | UI |
| `src/background.ts`, `src/lib/notion.ts` | Save to Notion, so it finishes even if the popup closes |
| `src/lib/properties.ts` | Map page details to database properties |

## Release

Installed copies check `updates.json` on `main` about once a day, so don't move or rename it.

1. Raise `version` in `src/manifest.json` and `package.json`, then run `pnpm package`.
2. Upload the zip to the [Add-on Developer Hub](https://addons.mozilla.org/developers/) as a new
   version, with the source from `git archive -o source.zip HEAD`. Download the signed `.xpi`.
3. Attach the `.xpi` to a GitHub release tagged `v<version>`.
4. Add the version to `updates` in `updates.json` and push:

   ```json
   { "version": "<version>", "update_link": "<address of the .xpi>" }
   ```

## Credits

Inspired by [Obsidian Web Clipper](https://github.com/obsidianmd/obsidian-clipper).

## License

[MIT](LICENSE)
