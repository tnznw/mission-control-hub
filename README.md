# Mission Control hub

The server side of Mission Control: each person's page, and the place their laptop's `mc` sends project
summaries, Claude Code session time and live sessions to. Run it on your own Awesomate account and your
Mission Control is yours alone: your hosting, your database, your invites.

This repository is published from Mission Control's own one. Changes made here are overwritten. The laptop
side is the engine: https://github.com/tnznw/mission-control-engine.

What it is: a Node app (Hono and Postgres). `src/api.ts` has the routes, `src/store.ts` the queries (every one
filters on the person), `src/index.ts` health checks and the page, `public/` the page itself, `src/admin.ts`
invites, `migrations/` the tables. Secrets are kept as SHA-256 hashes only. `npm test` runs the API on PGlite
(real Postgres in memory), with two people side by side who can't see or change each other's things.

## Set up with Claude Code

You need an Awesomate account that can host Node apps, Claude Code connected to it (hub.awesomate.ai/claude,
"Connect Claude Code"), GitHub with `gh` signed in, Node 20 or later, and git. Paste this into Claude Code, in
any folder:

> Set up my own Mission Control hub on my Awesomate account. Clone https://github.com/tnznw/mission-control-hub
> into ~/mission-control-hub, then follow "Steps for Claude" in its README.md. My name is <your name>.

### Steps for Claude

Tell the person in a line what you did after each step. Ask before anything goes live (step 5).

1. **Check** `awesomate_whoami` names the account they mean, and that the account can host a Node app
   (`awesomate_get_context`). Check `gh auth status`, Node 20 or later and git.
2. **Their own repository.** Make a new private repository on their GitHub (`gh repo create <name> --private`)
   and push this code to it as its first commit. Not a fork: a fork of a public repository is public. Keep this
   one as the `upstream` remote, for updates.
3. **Bring it onto Awesomate** as an existing app: load the awesomate-app-builder skill and follow
   "Bringing an existing app". `awesomate_app_migration_plan` drives it: a Node app with Postgres (suggest the
   name `missioncontrol`), linked to their repository, the plumbing written by `awesomate_app_scaffold` with
   `mode: 'adopt'` (it adds `.awesomate.json`, the deploy workflow and the security gate; touch nothing else),
   then the deploy key. The deploy contract's migrate step is this app's own runner, `node dist/migrate.js`,
   which applies `migrations/*.sql` in order.
4. **Dev first.** Push `dev`, watch the run, and check `/api/ready` on the dev address with `awesomate_app_health`.
5. **Live, with their OK.** Then `staging` and `main`. Read the real addresses from `awesomate_app_get`.
6. **Their invite.** Over SSH on their hosting:
   `cd ~/apps/<app>-prod && node dist/admin.js invite "<their name>"`. It prints a one-time join link, good for
   14 days (`--days 1-60` to change it). Give it to them. `node dist/admin.js people` lists who has joined.
7. **Hand over to the engine.** They open the link and press "Create my Mission Control"; the page shows their
   laptop key and the install steps. Then they set up the engine as its README says ("Set up with Claude Code"),
   with one change: connect to their own hub, `mc connect https://<their live address> --paste`. If they already
   have an earlier Mission Control on that laptop, the engine's `mc init ... --adopt` switches it over and keeps
   their summaries and hours.

## Updates

New versions are published here. To take one: `git pull upstream main` in their repository, push `dev`, check
it, then `staging` and `main`. New tables come with the update, in `migrations/`, and apply on deploy.

## Inviting other people

Anyone they invite gets their own page on their hub: `node dist/admin.js invite "Name"` on the live app. People
can't see each other's things. The page link works like a password: anyone holding it sees that person's page.
