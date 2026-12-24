# Launch guide

How to put POGuard online for the first time, on free plans. Do the steps in order. Each one says what to do, what success looks like, and what to do if it fails.

**Not deployed yet.** The commands were rehearsed on one computer, with an encrypted database and a stand-in for Vercel. No real hosting account and no real Groq call has been used. Button names in **bold** come from each provider's own guides where they give them, read on 24 Dec 2026. Dashboards change, so a name may differ slightly.

## Before you start

| You need | For |
|---|---|
| The GitHub account that owns the repository | All steps |
| Accounts on [Supabase](https://supabase.com), [Render](https://render.com), [Vercel](https://vercel.com) and [Groq](https://console.groq.com). Signing in with GitHub is easiest | Hosting |
| A password manager | Keeping the secrets |
| This project on your computer, with `pnpm install` done | The checks |

Three rules:

- **Secrets go only into the dashboards and your password manager.** Never put them in a chat, a file in this project, a commit or a screenshot. The secrets are the database password and address, `PROXY_SECRET`, `IP_HASH_KEY` and the Groq key.
- **Do not add a payment card.** Everything here is free. Without a card, a service stops at its limit instead of charging you. If a page insists on a card, you probably chose a paid plan, so go back.
- **Do not share the link before step 9.**

How the parts connect:

```
Visitor -> Vercel (web app, and /api) -> Render (API) -> Supabase (database)
                                                      -> Groq (only for a visitor's own text)
```

Fill this in as you go. These two addresses are not secret:

- API address, from step 3: `https://________.onrender.com`
- Site address, from step 5: `https://________.vercel.app`

## Step 1. GitHub: put the launch code on `main`

Render and Vercel both deploy the `main` branch.

1. Open the repository on GitHub and click **Pull requests**, then **New pull request**.
2. Choose `main` as **base** and `phase-6-launch` as **compare**, then click **Create pull request**.
3. Read the changes, then click **Merge pull request** and **Confirm merge**.

**Success:** `render.yaml` is in the file list on the `main` branch.

**If it fails:**

- *"There isn't anything to compare"*: the branch has not been pushed, or is already merged. Look for `render.yaml` on `main`.
- *"This branch has conflicts"*: stop, and fix the conflicts on your computer first.

## Step 2. Supabase: create the database

If Supabase is not available to you, use Neon instead: see [Option B](#option-b-neon-and-a-github-action) and then continue with step 3.

**Create the project**

1. On the [Supabase dashboard](https://supabase.com/dashboard), click **New project**.
2. Name it `poguard`. For the region choose **Southeast Asia (Singapore)**, because the API runs there too.
3. Create a database password with your password manager: **at least 24 letters and numbers, no symbols**. Symbols break the database address. Save it now, because Supabase does not show it again.
4. If the form has a switch for the Data API, turn it **off**. Create the project and wait until it is ready, which takes a few minutes.

**Close the public door**

5. Open **Integrations**, then **Data API** ([direct link](https://supabase.com/dashboard/project/_/integrations/data_api/overview)). Turn **Enable Data API** off. POGuard does not use it, and it can make tables public.

**Encrypt the connection**

6. Open **Database**, then **Settings** ([direct link](https://supabase.com/dashboard/project/_/database/settings)), and find **SSL Configuration**.
7. Turn on **Enforce SSL on incoming connections**.
8. Click **Download Certificate** and keep the file for step 3. It is not secret.

**Copy the database address**

9. Click **Connect** at the top of the page and choose **Session pooler**. Do not choose "Direct connection", which Render cannot reach, or "Transaction pooler".
10. Copy the address into your password manager and replace `[YOUR-PASSWORD]`, including the brackets, with the password. The finished address is a secret.

**Success:** the address looks like `postgresql://postgres.abcdefgh:PASSWORD@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`. Check three things: it contains `pooler`, the port is `5432`, and no square brackets are left.

**If it fails:**

- *You lost the password, or used symbols*: set a new one on the same **Database**, **Settings** page. Then update `DATABASE_URL` in Render if you have done step 3.
- *You cannot create a project*: the free plan allows two active projects. Pause or delete one that you no longer need.

## Step 3. Render: start the API

1. On the [Render dashboard](https://dashboard.render.com), click **New**, then **Blueprint**.
2. Click **Connect** beside the POGuard repository. If it is not in the list, give Render access to it on GitHub when asked.
3. Enter the name `poguard` and choose the branch `main`. Render finds `render.yaml` by itself.
4. Render asks for three values:

   | Name | What to enter |
   |---|---|
   | `DATABASE_URL` | The finished address from step 2 |
   | `DATABASE_CA_CERT` | Open the certificate file in Notepad, copy everything including the `BEGIN` and `END` lines, and paste it. It does not matter if the lines run together |
   | `LLM_PROVIDER` | `fake`. Groq stays off until step 8 |

   Render makes up `PROXY_SECRET` and `IP_HASH_KEY` itself, so it does not ask for them.
5. Check that the list shows one web service, `poguard-api`, on the free plan. Click **Deploy Blueprint**.
6. Open the `poguard-api` service, then **Logs**. The first deploy takes several minutes.

**Success:** three things are true.

- The log contains `All migrations have been successfully applied`, `Seed data is ready: 19 POs, 20 new emails` and `LLM provider: fake`.
- The service is marked as live.
- The API address, shown at the top of the service page, answers `{"status":"ok"}` when you add `/health` to it. Any other page there answers `403`. That is correct: only the website may use the API.

Write down the API address.

**If it fails,** find the first error in the log:

| The log says | What to do |
|---|---|
| `DATABASE_URL is not a valid address` | A space, a line break or a `[YOUR-PASSWORD]` placeholder is still in it |
| `password authentication failed`, or `tenant or user not found` | Copy the address again from step 2. The user name must have the project code after `postgres.` |
| `DATABASE_CA_CERT is not a certificate` | Paste the whole content of the file, not its name |
| `Error opening a TLS connection` | The certificate is from another project, or incomplete. Download it again |
| `Can't reach database server`, or a timeout | You copied the direct address. It must contain `pooler`. Also check that the Supabase project is not paused |
| `MaxClientsInSessionMode` | Too many connections at once. Wait two minutes and deploy again |
| `The database session must use UTC` | See [The database must use UTC](#the-database-must-use-utc) |
| `PROXY_SECRET must be set` | Open **Environment** and check that it exists. If not, click **Add variable** and add one with 40 or more random letters and numbers from your password manager |

To correct a value, open **Environment** in the service, click **Edit**, change it, and choose **Save, rebuild, and deploy**. A failed deploy never replaces a working version.

## Step 4. Turn on the 24-hour cleanup

Visitors are told that their emails are deleted after 24 hours. One database function does that: `delete_expired_visitor_data()`. It can delete nothing else. Something has to call it every hour. Choose **one** option.

### Option A: Supabase, inside the database

1. Open **Integrations**, then **Cron** ([direct link](https://supabase.com/dashboard/project/_/integrations/cron/overview)), and enable the `pg_cron` extension.
2. Open **SQL Editor**, paste this and click **Run**:

   ```sql
   select cron.schedule('poguard-cleanup', '7 * * * *', 'select * from public.delete_expired_visitor_data()');
   ```

3. Replace it with this and click **Run** again, to check that the function works:

   ```sql
   select * from public.delete_expired_visitor_data();
   ```

**Success:** the first command answers with a job number. The second answers `messages 0, reviews 0`. The job `poguard-cleanup` is listed under **Cron**, **Jobs**. After the next full hour plus 7 minutes, **History** beside it shows a successful run.

**If it fails:**

- *`schema "cron" does not exist`*: the extension is not enabled yet. Repeat point 1.
- *`function ... does not exist`*: step 3 has not finished. The first deploy creates the function.

### Option B: Neon and a GitHub Action

Use this if Supabase is not available. Neon's free plan stops the database when it is idle, and its scheduler stops with it, so GitHub calls the same function from outside. No code changes.

**Create the database**, in place of step 2:

1. In the [Neon console](https://console.neon.tech), click **New Project**. Name it `poguard`, choose the region **AWS Asia Pacific (Singapore)** and click **Create project**.
2. Click **Connect** and turn the **Connection pooling** toggle **off**. The address must not contain `-pooler`, because Neon's pooler does not keep the settings POGuard needs.
3. Copy the address into your password manager. It is a secret.
4. Do step 3 with this address. For `DATABASE_CA_CERT` enter `none`, because Neon's certificate is public.

**Schedule the cleanup:**

5. In the GitHub repository, open **Settings**, then **Secrets and variables**, then **Actions**.
6. On the **Secrets** tab click **New repository secret**. Name: `DATABASE_URL`. Value: the Neon address. Click **Add secret**.
7. On the **Variables** tab click **New repository variable**. Name: `CLEANUP_BY_GITHUB`. Value: `true`. Click **Add variable**.
8. Open the **Actions** tab, click **Delete expired visitor data** on the left, then **Run workflow** twice, to open the menu and to confirm.

**Success:** the run gets a green tick, and its log shows one row with `messages` and `reviews`.

**If it fails:**

- *The job is skipped*: the variable is missing, or is not exactly `true`.
- *`The repository secret DATABASE_URL is not set`*: you added it as a variable. Delete that variable at once, because variables are not hidden, reset the database password, and add the new address as a secret.
- *`certificate verify failed`*: this database's certificate is not public. Add the certificate file's content as a second secret, `DATABASE_CA_CERT`.

GitHub can start scheduled jobs late, and [stops them in a public repository after 60 days without activity](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows). To start them again, open the workflow and click **Enable workflow**. Until then, the site still hides visitor data after 24 hours, but it is not deleted.

**Moving later from Supabase to Neon:** do points 1 to 8, but change `DATABASE_URL` and `DATABASE_CA_CERT` under **Environment** in Render and choose **Save, rebuild, and deploy**. The deploy creates the tables and the sample data. Visitor data from the last 24 hours is not moved. Then delete the Supabase project.

## Step 5. Vercel: publish the web app

**Copy the shared secret**

1. In Render, open `poguard-api`, then **Environment**. Show the value of `PROXY_SECRET` and copy it. It proves to the API that a request came through your website.

**Create the project**

2. On the [Vercel dashboard](https://vercel.com/dashboard), click **Create New**, then **Project**.
3. Under **Import Git Repository**, click **Import** beside the POGuard repository.
4. Beside **Root Directory** click **Edit** and choose `apps/web`. Vercel should then recognise **Vite**. Leave the build settings alone.
5. Open **Environment Variables** and add two. If you can choose environments, choose **Production** only.

   | Name | Type | Value |
   |---|---|---|
   | `API_ORIGIN` | Config | The API address from step 3, starting with `https://` and with no `/` at the end |
   | `PROXY_SECRET` | Secret | The value you copied from Render |

6. Click **Deploy**.

**Success:** the deployment finishes and shows a site address ending in `.vercel.app`. The site opens. The first time, it may say "The demo server is waking up" for about a minute, and then shows 20 sample emails.

Write down the site address. Use the short one from the project page, not the long one that belongs to a single deployment.

**If it fails:**

| What you see | What to do |
|---|---|
| The build fails, or you see a `404` page | **Root Directory** is not `apps/web`. Change it in the project's settings, then redeploy |
| Vercel asks visitors to log in | You opened the address of a single deployment. Use the short address |
| "The request was not accepted", or `403` | `PROXY_SECRET` is not the same in Render and Vercel. Copy it again, without spaces |
| "The demo server did not wake up" | Open the API address with `/health`. If that works, `API_ORIGIN` is wrong |

Changed variables only apply to a new deployment: open **Deployments**, click the three dots beside the newest one, and choose **Redeploy**.

## Step 6. Your computer: check the site

Run this in the project folder, with your own two addresses:

```powershell
pnpm check:site https://YOUR-SITE.vercel.app --api=https://YOUR-API.onrender.com
```

It does not use Groq. It leaves one example try, which the cleanup deletes.

**Success:** every line starts with `PASS`, and the last line is `Everything passed.` One thing you must check yourself: the address after "the API sees" must be **your own** internet address. Compare it with [ifconfig.co](https://ifconfig.co). Then open the site on your phone with Wi-Fi off, to be sure that it works elsewhere too.

If your computer uses IPv6 for one site and IPv4 for the other, the two look completely different. In that case run the check once more through your phone's hotspot. The address must change.

**If it fails:**

| The line says | What to do |
|---|---|
| `Web app: ... the security headers are missing` | **Root Directory** in Vercel must be `apps/web` |
| `API: ... not from the API` | Check `API_ORIGIN` in Vercel, and the Render log |
| `API: the API refused the website (403)` | `PROXY_SECRET` differs. Copy it again from Render to Vercel and redeploy |
| `Visitor address: a visitor can make one up` | **Stop. Do not turn on Groq**, because the limits would not work |
| `Visitor address` passes, but the address is not yours | **Stop.** All visitors would share one limit |
| `Sample inbox: ... instead of 20` | Look for `Seed data is ready` in the Render log and deploy again |
| `Direct access: the API answered 200` | **Stop.** Check in the Render log that the service runs the newest version |

For the lines marked **Stop**, leave Groq off and fix the code first. The examples can stay online.

## Step 7. Groq: check the plan and create a key

1. Open the [Groq console](https://console.groq.com). Check that you are on the **Free** plan, with no card.
2. Open [Limits](https://console.groq.com/settings/limits). Find `openai/gpt-oss-120b` and `openai/gpt-oss-20b`.
3. Open [API Keys](https://console.groq.com/keys) and create a key named `poguard-demo`. Save it in your password manager. Use it only for this demo, so that you can delete it without breaking your evals.

**Success:** both models allow at least 10 requests a minute and 100 a day. [Groq's page](https://console.groq.com/docs/rate-limits) showed exactly that on 24 Dec 2026. The demo makes at most 40 live tries a day, and each uses one or two requests per model.

**If it fails:**

- *Your daily limit is lower than 100*: do not go on. `LIMITS.live.everyone` in `apps/api/src/limits.ts` must first become less than half of it.
- *A model is missing*: check [Groq's deprecations](https://console.groq.com/docs/deprecations). Another model would need new evals first.

Your own evals use the same daily allowance. Do not run them on a day when you show the demo.

## Step 8. Render: turn Groq on

1. Open `poguard-api`, then **Environment**, and click **Edit**.
2. Click **Add variable**. Key: `GROQ_API_KEY`. Value: the key from step 7.
3. Change `LLM_PROVIDER` from `fake` to `groq`.
4. Choose **Save and deploy**.

**Success:** the log ends with `LLM provider: groq`. The **Try your own** page says that your own text is sent to Groq.

**If it fails:**

- *`GROQ_API_KEY is not set`*: the name has a typing mistake, or the value is empty.
- *`LLM_PROVIDER must be "fake" or "groq"`*: it must be exactly `groq`, in small letters.

## Step 9. The one real Groq test

This is the first real call through the whole site, so do it before you share the link.

```powershell
pnpm check:site https://YOUR-SITE.vercel.app --api=https://YOUR-API.onrender.com --live
```

It sends one made-up email. That uses 2 of the day's Groq requests, or up to 4 if an answer has to be asked for again.

**Success:** `PASS  Live Groq: Groq read the email in ... seconds`. The decision after it can be `ACCEPTED` or `NEEDS_REVIEW`. The test is about the connection, not about how well the email was read. If it is `NEEDS_REVIEW`, note it down as something to look into later.

**If it fails,** turn Groq off again first: set `LLM_PROVIDER` back to `fake` and choose **Save and deploy**. Then look at the reason:

| Reason | What to do |
|---|---|
| `busy` | Groq's limit for one minute. Wait two minutes and test again |
| `daily_limit` | Used up for today, perhaps by your evals. Test again tomorrow |
| `timeout` | Groq took over 20 seconds. Test again later. If it happens every time, the time limit needs another look |
| `unavailable` | Open the Render log and find the line marked `Groq`. `401` means that the key is wrong |
| `Groq's answer could not be used` | The answer had the wrong form twice. Do not change the prompt: it is frozen, and a change needs new test emails |

The output holds no secrets, so you can share it when you ask for help. Check a Render log before you share it.

## Step 10. GitHub: turn on the daily check

This opens the site four times a day. It keeps the free Supabase project from [pausing after about a week without use](https://supabase.com/docs/guides/platform/free-project-pausing), and warns you when something is wrong.

1. In the GitHub repository open **Settings**, then **Secrets and variables**, then **Actions**, then the **Variables** tab.
2. Click **New repository variable**. Name: `SITE_URL`. Value: the site address. Click **Add variable**.
3. Open the **Actions** tab, click **Check the live site** on the left, then **Run workflow** twice.

**Success:** a green tick, and `Cleanup: ok` in the log.

**If it fails:** *skipped* means that `SITE_URL` is missing. For *`Visitor data is older than 26 hours`*, see [The cleanup is late](#the-cleanup-is-late).

## Step 11. Launch

1. Open the site in a private window. Open an order, try an example, and try one text of your own.
2. Do the same on your phone.
3. Record a short video. Show no dashboards.
4. Add the demo link and the video to the README, and change its "Status" section. Commit and push.
5. Open the site a minute before you send the link to somebody, so that it is awake.

**Success:** a person who has never seen it can use it without logging in or asking you anything.

## If something goes wrong later

### Turn Groq off

In Render: **Environment**, set `LLM_PROVIDER` to `fake`, **Save and deploy**. The examples keep working. If the key may have leaked, delete it in the Groq console first.

### Go back to an older version

In Render open **Deploys**, and in Vercel open **Deployments**. Both let you return to an earlier version. The database does not go back with them.

### The cleanup is late

1. Run `select * from public.delete_expired_visitor_data();` in the database's **SQL Editor**. This deletes the late data at once.
2. Supabase: look at **Integrations**, **Cron**, **Jobs**, and check that `poguard-cleanup` is active. **History** shows the error.
3. Neon: look at the **Actions** tab on GitHub and check that **Delete expired visitor data** is enabled.

### The database must use UTC

The API stops at the start if the database works in another time zone, because it would delete visitor data at the wrong time. In the **SQL Editor**, run this with your database's name (`postgres` on Supabase, usually `neondb` on Neon), then deploy again:

```sql
alter database postgres set timezone to 'UTC';
```

### Supabase paused the project

Open the project in Supabase and click **Resume project**. Then check that step 10 still runs.

### A secret may have leaked

| Secret | What to do |
|---|---|
| Groq key | Delete it in the Groq console, create a new one, and change it in Render |
| Database password | Set a new one in the database's settings, and change `DATABASE_URL` in Render, and in GitHub if you use option B |
| `PROXY_SECRET` | Put a new random value of 40 or more letters and numbers in Render **and** Vercel, then redeploy both. The site does not work in between |
| `IP_HASH_KEY` | Change it in Render. The limits per address start again from zero |

## Limits to know

| What | Limit | When it is reached |
|---|---|---|
| Live tries | 5 per visitor session and 15 per internet address in 24 hours | A message, and the text stays in the box |
| Live tries for everyone | 40 in 24 hours | The email goes to review, and the page says why |
| One live try | 20 seconds | The email goes to review, and the page says why |
| Submissions and reviews | 60 per session and 180 per address in one hour | A message |
| [Render](https://render.com/docs/free.md) | Sleeps after 15 minutes, 750 hours a month | About a minute to wake up, with a message |
| [Supabase](https://supabase.com/docs/guides/platform/billing-on-supabase) | 500 MB | Far more than 24 hours of tries should need |

The examples never use a live try.
