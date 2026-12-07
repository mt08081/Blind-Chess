# Hosting Blind Chess Online for Free (Static Browser Build)

Hugging Face now requires a paid plan for Docker/Gradio Spaces, while **Static Spaces remain 100% free**.
To give you free HTTPS hosting anywhere, `npm run build:static` compiles the entire Blind Chess app (`chess.js`, audio DSP, spoken move parser, AI opponent, and `atamano/whisper-chess-tiny` via `@huggingface/transformers` inside a Web Worker) into a static `docs/` folder — **no backend server needed**.

- **Cost:** \$0 forever (no credit card, no sleep/cold-start, automatic HTTPS).
- **How the model works:** On your very first visit on a device, your browser downloads `atamano/whisper-chess-tiny` (~62 MB) once and caches it locally in browser storage. Every move and every visit after that runs locally in your browser.
- **License note:** `atamano/whisper-chess-tiny` is licensed under **CC BY-NC-SA 4.0** (free for personal practice and non-commercial use).

---

## Option A: Hugging Face Static Space (Easiest — Upload or Git Push)

### Method 1: Drag-and-Drop in the Browser (2 minutes, no Git needed)
1. On your Hugging Face **Create a new Space** page:
   - **Space name:** e.g. `blind-chess`
   - **License:** `cc-by-nc-sa-4.0`
   - **Space SDK:** select **Static** → **Blank**
   - **Visibility:** **Private** (for personal practice) or **Public**
   - Click **Create Space**.
2. Open the **Files** tab in your new Space → click **Add file** → **Upload files**.
3. Upload the files inside `c:\Users\mhass\Downloads\Blind Chess\docs\`:
   - `index.html`
   - `styles.css`
   - `app.bundle.js`
   - `asrWorker.js`
   *(Click **Commit changes to main**.)*
4. Open the **App** tab (or the direct `https://<YOUR_HF_USERNAME>-blind-chess.hf.space` URL from **Embed this Space**) and allow microphone access!

### Method 2: Push the Whole Repo via Git
Because `README.md` already has `sdk: static` and `app_file: docs/index.html` at the top, you can also push this folder directly:
```powershell
git init
git add .
git commit -m "Deploy Blind Chess static app"
git remote add space https://huggingface.co/spaces/<YOUR_HF_USERNAME>/blind-chess
git push space master:main
```
*(If your local branch is `main`, run `git push space main`.)*

---

## Option B: GitHub Pages (100% Free)
1. Push this repo to GitHub.
2. In your GitHub repo go to **Settings → Pages**.
3. Under **Build and deployment**, set **Source: Deploy from a branch**, **Branch: `main` (or `master`)**, folder **`/docs`**, and click **Save**.
4. Your site goes live over HTTPS at `https://<username>.github.io/<repo>/`.

---

## Option C: Cloudflare Pages or Netlify (100% Free)
- Drag and drop the `docs/` folder straight into **Netlify Drop** (`https://app.netlify.com/drop`) or **Cloudflare Pages** direct upload — you get an instant HTTPS URL in seconds.
