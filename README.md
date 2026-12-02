# Nutris app (version 1)

A simple web app for Nutris DME bookings: take a request, pick a nurse in priority order, and see each day's to-dos.

## What it does

- **Today:** bookings with no nurse yet, client prep calls due in the next 2 days, missing documents to chase, and the next 7 days.
- **Bookings:** add and edit DME requests with the same checklist as ServiceM8. Each document has a status: Received, Don't have it, Don't have it yet or Won't have it.
- **Assigning a nurse:** each booking lists that state's active nurses in order. Anyone below their promised weekly appointments comes first, then everyone else by priority. Use Text or Call to reach them from your phone, then tap Assign.
- **Nurses:** roster with state, priority, promised appointments per week and travel radius.
- **Law firm booking links:** each firm gets its own link to a short booking form (no login). They enter the client and exam details and attach the demand and response letters. The request appears on Today as a new request.
- **Documents:** each booking stores its files on the data disk: letters, the nurse's summary, the exam audio. Only signed-in staff can download them.
- **History:** each law firm's page lists its clients and appointments, and each nurse's page lists their exams.
- **CSV download:** exports every booking with the same columns as the Bookings 2026 tab in the hub sheet.
- **One team password** guards the app.

No packages are needed. It uses Node 22's built-in web server and SQLite.

## Run it on your computer

```
npm start
```

Open http://localhost:3000. The password is `nutris`.

## Deploy on Render

1. Push this folder to a GitHub repo.
2. In Render, go to **New → Blueprint** and choose the repo. Render reads `render.yaml` and creates:
   - a web service on the Starter plan, which is needed for the disk
   - a 1 GB disk at `/var/data` that holds the database
   - a generated `SESSION_SECRET`
3. When Render asks for `APP_PASSWORD`, enter the team password.
4. When it's live, open the `onrender.com` link and sign in.

## Custom domain

1. In Render, open the service and go to **Settings → Custom Domains**, then add the domain (for example `app.nutrisconsulting.com`).
2. Where the domain's DNS is managed, add the CNAME record Render shows: `app` pointing to `nutris-app.onrender.com`.
3. Render issues the HTTPS certificate on its own once the DNS record is found.

## Coming in version 2

- Automatic nurse texts with accept/decline links, using Twilio.
- Automatic reminders, plus a separate login for each staff member.
- Individual logins so nurses and law firms can see their own history and upload files themselves.
