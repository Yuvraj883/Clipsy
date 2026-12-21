# Connect YouTube with your own Google Cloud project

Cleepsy never asks for your Google password. You create an OAuth client, paste the client id and secret into `.env.local` or Settings, and sign in through Google's page. Tokens stay encrypted in the local SQLite database.

Uploads from an unverified app are often locked to private until Google finishes an audit. That is a Google policy, not a Cleepsy setting. Keep the default privacy on private until you have confirmed a real upload.

## 1. Create the project

1. Open [Google Cloud Console](https://console.cloud.google.com/) with the Google account that owns the YouTube channel.
2. Create a project, for example `cleepsy-local`.
3. APIs & Services → Library → enable **YouTube Data API v3**.

## 2. OAuth consent screen

1. APIs & Services → OAuth consent screen.
2. User type: **External**.
3. Publishing status: **Testing**.
4. App name: `Cleepsy`.
5. Add your own Google account under **Test users**.
6. Scopes to add when asked:
   - `https://www.googleapis.com/auth/youtube.upload`
   - `https://www.googleapis.com/auth/youtube.readonly`
7. Leave the app in Testing. Do not submit it for verification unless you later want public uploads from an unverified app to be allowed by Google.

## 3. Create the client

1. APIs & Services → Credentials → Create credentials → OAuth client ID.
2. Application type: **Web application** (a Desktop client also works if you add the same redirect).
3. Authorized redirect URI:

   `http://127.0.0.1:43123/api/youtube/callback`

4. Copy the client id and client secret.

## 4. Give them to Cleepsy

Either put them in `.env.local`:

```
GOOGLE_CLIENT_ID="....apps.googleusercontent.com"
GOOGLE_CLIENT_SECRET="...."
GOOGLE_REDIRECT_URI="http://127.0.0.1:43123/api/youtube/callback"
TOKEN_ENCRYPTION_KEY="a long random string"
```

or paste the id and secret on the Settings page. A secret saved in Settings is encrypted with `TOKEN_ENCRYPTION_KEY`. Values in `.env.local` win when both are set.

Restart `npm run dev` after changing `.env.local`.

## 5. Connect

1. Open Publishing.
2. Click **Connect YouTube**.
3. Approve the consent screen with the test user you added.
4. Cleepsy stores the refresh token encrypted, lists your channel, and returns to Publishing.

Disconnect deletes the local token and asks Google to revoke it. If Google still lists the app, remove it at https://myaccount.google.com/permissions.

## Quota

The default YouTube Data API quota is 10,000 units per day. `videos.insert` costs 1,600 units, so a fresh project can upload about six videos a day. Cleepsy tracks units locally and refuses a call that would pass the limit. The counter resets on the machine's local date. A failed retry searches your channel for the clip marker before inserting again, and that search costs 100 units.

## Scheduled public videos

YouTube only accepts `status.publishAt` when the video is uploaded as private. Cleepsy does that for a future public time: the file goes up private, and YouTube flips it to public at `publishAt`. Unlisted or private schedules wait on this Mac and upload when the time arrives, because YouTube will not schedule those states with `publishAt`.

The Mac has to be on, with Cleepsy running, for a locally waited upload. A YouTube `publishAt` time does not need the Mac to stay awake after the upload succeeds.
