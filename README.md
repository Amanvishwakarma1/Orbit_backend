# Orbit Backend & Admin Web Portal (Render + MongoDB)

Standalone Node.js/Express backend powered by **MongoDB** (`mongoose`) and designed for **Render** deployment, supporting the **Orbit** Android app for:
1. **Real-Time Field & Office GPS/Cellular Tracking** (`/api/attendance`, `/api/footprints`, `/api/geofences`, `/api/settings`)
2. **Offline-Resilient GPS-Tagged Photo Upload & Gallery** (`/api/media`)

Includes a built-in **Orbit Admin Web Portal** served automatically at `https://<your-render-service>.onrender.com/`.

---

## Step 1: Create Your MongoDB Database (MongoDB Atlas)
1. Create a free M0 cluster on [MongoDB Atlas](https://www.mongodb.com/atlas).
2. In **Database Access**, create a database user with Read/Write permissions.
3. In **Network Access**, add `0.0.0.0/0` ("Allow Access from Anywhere") so Render's outbound servers can connect reliably.
4. Copy your connection string (`MONGODB_URI`), e.g.:
   ```text
   mongodb+srv://<username>:<password>@cluster0.xxxxx.mongodb.net/orbit?retryWrites=true&w=majority
   ```

---

## Step 2: Deploy to Render
1. Push this `backend/` folder to a GitHub/GitLab repository (or select `backend` as your Root Directory if pushing the full `Orbit` repo).
2. On Render, either click **New + -> Blueprint** (uses [render.yaml](./render.yaml)) or **New + -> Web Service** with:
   - **Runtime:** `Node`
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/health`
3. Add these **Environment Variables** in the Render Dashboard:

```env
NODE_ENV=production
MONGODB_URI=mongodb+srv://USER:PASSWORD@CLUSTER.mongodb.net/orbit?retryWrites=true&w=majority
JWT_SECRET=your-long-random-secret-key

# Automatically seeded on first startup if Employees collection is empty
DEFAULT_ADMIN_EMAIL=admin@orbit.app
DEFAULT_ADMIN_PASSWORD=OrbitAdmin@2026
DEFAULT_ADMIN_NAME=Orbit Admin

# Strongly Recommended on Render (Render's local disk resets on sleep/redeploy)
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=
```

> **Note on Photo Storage on Render:** Free/standard Render containers use ephemeral local storage. Adding free **Cloudinary** credentials ensures geotagged photos remain permanently stored; if omitted, Orbit saves images locally under `./uploads` (`/static/uploads/...`).

---

## Step 3: Verify & Connect the APK
1. Open `https://<your-service>.onrender.com/health` — confirm you receive:
   `{"status":"ok","service":"orbit-backend","database":"mongodb","dbConfigured":true,"dbConnected":true,...}`
2. Open `https://<your-service>.onrender.com/` to log into the **Orbit Admin Portal** using `DEFAULT_ADMIN_EMAIL` / `DEFAULT_ADMIN_PASSWORD` and add your users.
3. Reply with your Render API base URL:
   `https://<your-service>.onrender.com/api`
   so it can be baked into the **Orbit release APK**.

---

## Optional: Run Locally with Node.js (>= 18) or Docker
```bash
cd backend
cp .env.example .env
# Edit .env with your MONGODB_URI and JWT_SECRET
npm install
npm start
```
Or with Docker Compose (starts MongoDB 7 + Orbit API):
```bash
docker compose up -d --build
```
