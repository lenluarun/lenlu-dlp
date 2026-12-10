# Deploying LENLU DLP Web Frontend (Hybrid Mode)

This guide walks you through deploying the **static frontend page** online (so you can access it via an online website URL) while keeping it connected to the **local Node.js backend** running on your computer for downloading videos.

---

## Step 1: Choose Your Frontend Hosting Provider

Since the frontend is a single-page static website (`index.html`), you can host it for free on Vercel, GitHub Pages, or Netlify.

### Option A: Deploying to Vercel (Recommended)

Vercel is the easiest option and takes less than 2 minutes.

1. **Install Vercel CLI** (if you don't have it):
   ```bash
   npm install -g vercel
   ```
2. **Deploy the repository**:
   Open PowerShell/Terminal in the project root and run:
   ```bash
   vercel .
   ```
3. Follow the CLI prompts:
   - Log in or sign up to Vercel (it's free).
   - Set project name (e.g., `lenlu-dlp`).
   - Vercel will upload and give you a public URL (e.g., `https://lenlu-dlp.vercel.app`).

---

### Option B: Deploying to GitHub Pages

If you have this project hosted on GitHub, you can enable GitHub Pages:

1. Push your repository to GitHub.
2. Go to **Settings** > **Pages** inside your GitHub repository page.
3. Under **Build and deployment**, select **Deploy from a branch**.
4. Choose `main` branch and the root `/` folder.
5. Click **Save**. Within a few minutes, your site will be live at `https://<username>.github.io/<repository-name>`.

---

## Step 2: Start the Local Node.js Server

Install Node.js and yt-dlp as described in the [source setup](../README.md#run-from-source). Set `deployed_frontend_url` in `app/gui/settings.json` to the HTTPS URL where you published the frontend. From the repository root, run:

```sh
node server.mjs
```

## Step 3: Connect the Hosted Frontend

Open the hosted app and enter `http://127.0.0.1:3000` in the connection dialog. Select **CONNECT_NOW**, and grant local network access if your browser prompts for it. Use the configured port if you changed `PORT`. The Console's command execution requires the frontend served by the Node server at `http://127.0.0.1:3000/app`.
