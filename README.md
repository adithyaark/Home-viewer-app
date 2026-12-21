# Home Camera

Turn an old Android phone into a home camera you can watch live from anywhere,
for free, in the browser. Plain HTML/CSS/JavaScript, no build step.

```
Old phone (Camera mode, home Wi-Fi)  ── encrypted WebRTC video ──►  Your phone(s) (Viewer mode, any network)
          │                                                              │
          └──── Firebase Realtime Database: small setup messages only ───┘
               STUN (Cloudflare, free): helps the phones find each other
               TURN relay (optional, free tier): used only if a direct link is impossible
```

- **1 camera, up to 2 viewers.** A third viewer gets a "maximum reached" message.
- Video goes **phone-to-phone** wherever possible. Firebase never carries video.
- **Viewer controls:** flashlight (if the camera phone allows it), quality (Low/Medium/High), recording, full screen.
- **Camera features:**
  - keeps the screen awake
  - reconnects after Wi-Fi drops
  - can record locally
  - detects people and sends Telegram notifications
  - "Dark screen" mode
  - can start itself automatically when the page opens

## Files

| File | What it does |
|---|---|
| `index.html` | All screens: start, camera, viewer, settings |
| `css/style.css` | Mobile layout, large buttons |
| `js/app.js` | Chooses which screen to show |
| `js/config.js` | **Your Firebase config goes here** |
| `js/signaling.js` | Firebase sign-in and database helpers (loaded from Google's CDN, v13.5.1) |
| `js/camera.js` | Camera mode: back camera, a WebRTC connection per viewer, reconnecting, flashlight |
| `js/viewer.js` | Viewer mode: join by code, show video, status, controls |
| `js/recorder.js` | Recording with the browser's MediaRecorder; saves a file to the phone |
| `js/wakelock.js` | Screen Wake Lock (keeps the screen on) |
| `js/settings.js` | TURN relay settings, stored only in each phone's browser |
| `database.rules.json` | Firebase security rules: paste these into the Firebase console |

---

## Step 1: Put the code on GitHub

1. Sign in at github.com → **New repository**.
   - Name it, e.g. `home-camera`.
   - Choose **Public**. GitHub Free only offers Pages for public repositories.
   - Create the repository.
2. Upload the files. Either:
   - Click **Add file → Upload files**, drag in everything in this folder (keep the `css` and `js` folders), then **Commit**. Or:
   - Use git:
     ```
     git init
     git add .
     git commit -m "Home camera"
     git branch -M main
     git remote add origin https://github.com/YOUR-NAME/home-camera.git
     git push -u origin main
     ```

> A public repo means anyone can read the code. That's fine: nothing secret is in it.
> The Firebase config identifies your project but isn't a password. Your data is protected by the rules
> from Step 2. Your TURN password is **never** put in the code (see Step 4).

## Step 2: Create the free Firebase project (signaling)

The Firebase console layout changes from time to time. If a button has a slightly different name, look for the closest match.

1. Go to https://console.firebase.google.com → **Create a project**. Analytics isn't needed.
   - Stay on the free **Spark** plan. Its pricing page says "No payment method needed".
2. **Realtime Database:**
   - Go to **Build → Realtime Database → Create database**.
   - Pick a location (an Asia location is closest to India) and start in **locked mode**.
   - Open the **Rules** tab. Delete what's there, paste in the whole of `database.rules.json`, then click **Publish**.
   - If the console reports a rules error, send me the message.
3. **Anonymous sign-in:** Go to **Build → Authentication → Get started → Sign-in method → Anonymous → Enable → Save**.
4. **Web config:**
   - Open **Project settings** (gear icon) → **General** → **Your apps** → web icon `</>`.
   - Register the app. Don't tick Firebase Hosting.
   - Copy the values from the `firebaseConfig` object it shows into `js/config.js`.
   - **`databaseURL` must be included.** If it's missing, create the Realtime Database first (part 2), then copy the config again.
5. Commit the updated `js/config.js` to GitHub.

## Step 3: Turn on GitHub Pages (free HTTPS hosting)

1. In your repository, open **Settings → Pages**.
2. Under **Build and deployment → Source**, choose **Deploy from a branch**.
3. Pick branch **main** and folder **/ (root)**, then click **Save**.
4. After a minute or two the page shows your URL: `https://YOUR-NAME.github.io/home-camera/`.
5. Tick **Enforce HTTPS** if it's offered. Browsers only allow camera access on HTTPS pages.

Every time you commit a change, the site updates within a few minutes.

## Step 4: TURN relay (strongly recommended for mobile data)

**Why you need it.** Mobile networks in India put many users behind shared addresses (carrier-grade NAT). Often the two phones can still connect directly, but sometimes they can't. When that happens, a **TURN server relays the (still encrypted) video**. I can't predict how often this will happen on your carrier. The viewer shows **LIVE (direct)** or **LIVE (relayed)** so you can see which is in use.

**Option A: ExpressTURN.** Their site says the free plan includes 1,000 GB a month.
1. Sign up at https://www.expressturn.com and open the dashboard.
2. Copy the TURN server address, username and password. The address looks like `turn:<server>:3478`.
3. On **both phones**: open the app → **Settings** → fill in **Option A** → **Save** → **Test TURN**. You should see "TURN works".

**Option B: Metered Open Relay.** Their site says 20 GB a month free, and sign-up is required.
1. Sign up at https://www.metered.ca/tools/openrelay/. Note your app domain (`yourapp.metered.live`) and API key.
2. On both phones: **Settings → Option B** → Save → Test TURN.

You can fill in both; the app gives all of them to WebRTC.
- **Where settings are kept:** only in that phone's browser storage. Clearing Chrome's site data erases them.
- **Data use:** relayed video counts against the TURN quota. Direct video doesn't.

---

## Run locally (on a computer)

Browsers treat `localhost` as secure, so the camera works there:

```
cd home-viewer-app
python -m http.server 8000
```

1. Open http://localhost:8000 in Chrome.
2. In one tab choose **Camera** (it uses your webcam). Copy the link.
3. Open the link in a second tab. You should see the video.

You still need the Firebase config from Step 2.

> A phone opening `http://YOUR-PC-IP:8000` is **not** a secure page, so the camera won't start there.
> Do phone tests on the GitHub Pages URL.

## Testing on two phones

**Set up the camera phone** (the Realme):
1. Open the GitHub Pages URL in **Chrome** → **Camera** → **Start camera** → allow camera access.
2. Tick **"Start the camera automatically when this page opens"**.
3. Tap **Share link** or **Copy link** and send the link to your phone.

**Then test these on your phone:**

1. **Same Wi-Fi first:** open the link on your phone. Expect **LIVE (direct)** within a few seconds.
2. **Mobile data:** turn Wi-Fi **off** on your phone and reload. Note whether it says *direct* or *relayed*.
   - If it never connects, set up TURN (Step 4) on **both** phones and try again.
3. **Wi-Fi drop on the camera side:** switch the home router off for about 30 seconds, then back on.
   - Both screens should show *reconnecting* and then go live again by themselves.
   - Allow up to about a minute after Wi-Fi returns.
4. **Second viewer:** open the link on another phone. Both should be live.
   - A third phone should get "2 people are already watching".
5. **Flashlight:** on the viewer, tap **Flashlight**. If it says "not available", your camera phone doesn't expose its flash to Chrome.
6. **Recording:** on the viewer, tap **● Record**, wait 10 seconds, then tap **■ Stop**. A file should download.
   - Play it from Chrome's Downloads.
   - If the gallery app won't play it, try VLC.
7. **Background:** switch apps on the viewer, then come back. It should reconnect.
8. **New code:** on the camera, tap **Remove viewers & make new code**. The viewer should show "The camera closed this room…", and the old link should stop working.

## Human movement alerts

1. In Telegram, open **BotFather** and send `/newbot`. Choose a name and username ending in `bot`.
2. Copy the bot token BotFather gives you.
3. Open your new bot in Telegram and send it `/start`.
4. Open this URL in a browser, replacing `<TOKEN>` with your bot token:
   `https://api.telegram.org/bot<TOKEN>/getUpdates`
5. Find the `chat.id` value in the JSON. For a private chat it is usually a positive number.
6. On the **camera phone**, open **Settings → Telegram alerts**, enter the token and chat ID, then tap
   **Test Telegram**.
7. Start the camera and tap **Enable Telegram alerts**.

The app downloads a person-detection model once, then checks the camera view roughly every 1.5 seconds.

- The first person detected sends a notification.
- Later person movement sends another notification and a camera-frame photo, with a 30-second cooldown.
- The camera page must remain open; the app cannot detect people when the page is closed.
- Telegram notifications arrive on your Telegram app even when the viewer browser is closed.
- The bot token is stored only in the camera phone's browser, not in the GitHub code. It is not as secure
  as a server-side bot secret; don't share the phone/browser profile or its site data.
- Detection uses the camera phone's processor and battery. It is not a security-grade alarm.
- The model is loaded from jsDelivr. If that CDN is blocked, detection won't start.

## Keep the camera phone running

- **Chrome on Android:** keep the page open and in front, and don't lock the phone.
  - Leave it on this page. Switching apps or turning the screen off will most likely stop the camera.
  - Use **Dark screen** to black out the display; the page stays in front and awake.
- **Phone settings** (Android menus vary by brand):
  - Set **Display → Screen timeout** to the maximum, as a backup in case the wake lock fails.
  - Turn battery optimisation **off** for Chrome. On many phones this is **Apps → Chrome → Battery → Unrestricted / Don't optimise**.
  - Turn off any "auto clean / RAM boost" feature that closes apps.
- **After a reboot or crash:** open Chrome. It usually reopens the tab, and with auto-start ticked the camera starts again.
  - Chrome may need to ask for camera permission again. If it does, tap Allow.
  - This needs someone at the phone. A web page can't start itself after a reboot.

## Recording: what's free and how it works

| Where | How | Notes |
|---|---|---|
| **Viewer phone** | ● Record while watching | Records what you see, so quality depends on your connection. Saved to your Downloads. |
| **Camera phone** | ● Record here on the camera screen | Better quality (original camera video, about 2 Mbps), but someone has to press the button on the camera phone. |

- **Length limit:** each recording stops by itself after **20 minutes** and saves.
  - The browser keeps the video in memory until then; longer recordings could crash an older phone.
  - Press Record again to continue.
- **File format:** whichever the browser supports, MP4 or WebM. The app checks at run time.
- **Not included:**
  - continuous recording
  - motion-triggered recording
  - cloud upload
  
  Free cloud storage would need extra setup and limits I haven't verified, and recording all the time on the old phone adds heat and fills storage. These can come later.

## How secure is it?

- **Video is encrypted** end to end between the phones: WebRTC encrypts media and doesn't allow switching it off. A TURN relay passes on encrypted packets it can't decode.
- **The room code is the key.** It's 20 random characters (about 99 bits), so it can't realistically be guessed.
  - **Anyone who has the link can watch**, so treat it like a password.
  - The code is after `#` in the link, and browsers don't send that part to the web server.
- **Viewer limit:** at most 2 viewers at once, enforced by the database rules. There's no list of rooms that anyone could browse.
- **If the link leaks:** tap **Remove viewers & make new code**. The old code stops working at once.
- **What third parties see:**
  - **Google (Firebase):** setup messages and IP addresses.
  - **Cloudflare (STUN):** IP addresses.
  - **Your TURN provider:** IP addresses and encrypted traffic, only when relayed.
  - **GitHub:** that someone loaded the page.
- **Limits:**
  - There are no user accounts or passwords, and the camera doesn't approve each viewer.
  - A malicious browser extension or malware on a phone could still see the video.
  - Don't point the camera anywhere you wouldn't accept that risk.

## Known limitations

- **Screen and tab:** the camera page must stay open, in front, with the screen on (Dark screen is fine). This is how browsers work, not something the app can change. The viewer pauses in the background to save data.
- **Battery and heat from charging all the time:**
  - A phone that's always plugged in, with the screen and camera running, gets warm. Over months, a battery kept at 100% and warm wears faster and can swell.
  - **Reduce the risk:**
    - Remove the case and keep the phone out of direct sun and away from heat sources.
    - Use Dark screen.
    - Use your phone's battery-protection or optimised-charging option if it has one.
  - **Check the phone now and then.** If the back bulges or the screen lifts, unplug it and stop using it.
- **Data use** (my estimates, not measured):
  - Low is roughly 100 MB/hour, Medium roughly 300 MB/hour, High roughly 650 MB/hour, per viewer.
  - The camera's home Wi-Fi uploads that amount for each viewer.
- **Free-tier limits:**
  - **Firebase Spark:** 100 simultaneous connections, 1 GB stored, about 360 MB/day downloaded. This app uses a tiny fraction.
  - **GitHub Pages:** 100 GB/month soft bandwidth limit.
  - **TURN:** your provider's monthly quota.
  - Providers can change free tiers; check their pages if something stops working.
- **Flashlight:** only shown if the phone's camera reports it to Chrome. Not every Android phone does.
- **iPhone:**
  - **Viewer:** should work in Safari, since Safari supports WebRTC.
  - **Camera mode:** expect it to stop as soon as the screen locks or Safari goes to the background.
  - **Flashlight control:** probably not available.
  - I haven't tested on an iPhone.

## Troubleshooting

| Message | Likely cause |
|---|---|
| "Setup needed" | `js/config.js` not filled in, or `databaseURL` missing |
| "Signaling failed: … permission denied" | Rules not published, or Anonymous sign-in not enabled |
| "No camera found for this code" | Wrong code, or the camera made a new code |
| "Camera is offline" | Camera page closed, phone asleep, or no Wi-Fi at home |
| Stuck on "Connecting to camera…" on mobile data | Needs TURN; set it up on **both** phones and run **Test TURN** |
| "Needs HTTPS" | You opened an `http://` address; use the `https://…github.io` link |
