const path = require("path");
const fs = require("fs");
const express = require("express");
const session = require("express-session");
const bcrypt = require("bcrypt");
const multer = require("multer");

const app = express();
const PORT = process.env.PORT || 3000;

const DB_PATH = path.join(__dirname, "data.db");
const UPLOAD_DIR = path.join(__dirname, "uploads");
const AVATAR_DIR = path.join(UPLOAD_DIR, "avatars");

if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}
if (!fs.existsSync(AVATAR_DIR)) {
  fs.mkdirSync(AVATAR_DIR, { recursive: true });
}
const sseClients = new Set();

function broadcast(event, payload) {
  const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  sseClients.forEach((client) => {
    client.res.write(data);
  });
}

function ensureDb() {
  if (!fs.existsSync(DB_PATH)) {
    const initial = {
      users: [],
      images: [],
      nextIds: { user: 1, image: 1 }
    };
    fs.writeFileSync(DB_PATH, JSON.stringify(initial, null, 2));
  }
}

function readDb() {
  ensureDb();
  const raw = fs.readFileSync(DB_PATH, "utf8");
  const db = JSON.parse(raw || "{}");
  let changed = false;
  if (Array.isArray(db.images)) {
    db.images.forEach((img) => {
      if (typeof img.downloadCount !== "number") {
        img.downloadCount = 0;
        changed = true;
      }
      if (!Array.isArray(img.likesBy)) {
        img.likesBy = [];
        changed = true;
      }
      if (typeof img.likeCount !== "number") {
        img.likeCount = img.likesBy.length;
        changed = true;
      }
    });
  }
  if (changed) {
    writeDb(db);
  }
  return db;
}

function writeDb(db) {
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}

function normalizeUsername(username) {
  return String(username || "").trim().toLowerCase();
}

function getAvatarUrl(user) {
  if (user && user.avatarFilename) {
    return `/uploads/avatars/${user.avatarFilename}`;
  }
  return "/default-profile.svg";
}

function sanitizeUser(user) {
  return {
    id: user.id,
    username: user.username,
    isAdmin: user.isAdmin,
    avatarUrl: getAvatarUrl(user),
    createdAt: user.createdAt
  };
}

function mapImage(db, img, currentUserId) {
  const user = db.users.find((u) => u.id === img.userId);
  const likesBy = Array.isArray(img.likesBy) ? img.likesBy : [];
  return {
    id: img.id,
    userId: img.userId,
    title: img.title,
    description: img.description,
    filename: img.filename,
    originalName: img.originalName,
    createdAt: img.createdAt,
    downloadCount: img.downloadCount || 0,
    likeCount: typeof img.likeCount === "number" ? img.likeCount : likesBy.length,
    likedByMe: currentUserId ? likesBy.includes(currentUserId) : false,
    uploader: user ? user.username : "Unknown",
    uploaderAvatar: getAvatarUrl(user),
    url: `/uploads/${img.filename}`
  };
}

function requireAuthApi(req, res, next) {
  if (!req.session.userId) {
    return res.status(401).json({ message: "กรุณาเข้าสู่ระบบ" });
  }
  return next();
}

function requireAdminApi(req, res, next) {
  const db = readDb();
  const user = db.users.find((u) => u.id === req.session.userId);
  if (!user || !user.isAdmin) {
    return res.status(403).json({ message: "ไม่มีสิทธิ์เข้าถึงหน้านี้" });
  }
  return next();
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    const safeExt = ext || ".jpg";
    const unique = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    cb(null, `${unique}${safeExt}`);
  }
});

const upload = multer({
  storage,
  fileFilter: (req, file, cb) => {
    if (file.mimetype && file.mimetype.startsWith("image/")) {
      return cb(null, true);
    }
    return cb(new Error("กรุณาอัปโหลดเฉพาะไฟล์รูปภาพ"));
  },
  limits: { fileSize: 8 * 1024 * 1024 }
});

const avatarStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, AVATAR_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    const safeExt = ext || ".jpg";
    const unique = `avatar-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    cb(null, `${unique}${safeExt}`);
  }
});

const uploadAvatar = multer({
  storage: avatarStorage,
  fileFilter: (req, file, cb) => {
    if (file.mimetype && file.mimetype.startsWith("image/")) {
      return cb(null, true);
    }
    return cb(new Error("กรุณาอัปโหลดเฉพาะไฟล์รูปภาพ"));
  },
  limits: { fileSize: 2 * 1024 * 1024 }
});

function optionalAvatarUpload(req, res, next) {
  const contentType = req.headers["content-type"] || "";
  if (contentType.includes("multipart/form-data")) {
    return uploadAvatar.single("avatar")(req, res, next);
  }
  return next();
}

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));
app.use("/uploads", express.static(UPLOAD_DIR));

app.use(
  session({
    secret: "gallery-secret-key",
    resave: false,
    saveUninitialized: false
  })
);

app.get("/api/events", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders && res.flushHeaders();

  res.write("event: ready\ndata: {}\n\n");

  const client = {
    res,
    timer: setInterval(() => {
      res.write("event: ping\ndata: {}\n\n");
    }, 25000)
  };
  sseClients.add(client);

  req.on("close", () => {
    clearInterval(client.timer);
    sseClients.delete(client);
  });
});

app.get("/api/me", (req, res) => {
  const db = readDb();
  const user = db.users.find((u) => u.id === req.session.userId);
  if (!user) {
    return res.json({ user: null });
  }
  return res.json({ user: sanitizeUser(user) });
});

app.post("/api/register", optionalAvatarUpload, async (req, res) => {
  const username = String(req.body.username || "").trim();
  const password = String(req.body.password || "").trim();
  const confirmPassword = String(req.body.confirmPassword || "").trim();
  if (!username || !password || !confirmPassword) {
    return res.status(400).json({ message: "กรุณากรอกข้อมูลให้ครบ" });
  }
  if (password !== confirmPassword) {
    return res.status(400).json({ message: "รหัสผ่านไม่ตรงกัน" });
  }

  const db = readDb();
  const normalized = normalizeUsername(username);
  const exists = db.users.find((u) => u.usernameLower === normalized);
  if (exists) {
    return res.status(409).json({ message: "ชื่อผู้ใช้นี้ถูกใช้แล้ว" });
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const isFirst = db.users.length === 0;
  const newUser = {
    id: db.nextIds.user++,
    username,
    usernameLower: normalized,
    passwordHash,
    isAdmin: isFirst,
    avatarFilename: req.file ? req.file.filename : null,
    createdAt: new Date().toISOString()
  };
  db.users.push(newUser);
  writeDb(db);

  req.session.userId = newUser.id;
  return res.json({ user: sanitizeUser(newUser) });
});

app.post("/api/login", async (req, res) => {
  const username = String(req.body.username || "").trim();
  const password = String(req.body.password || "").trim();
  const db = readDb();
  const normalized = normalizeUsername(username);
  const user = db.users.find((u) => u.usernameLower === normalized);
  if (!user) {
    return res.status(401).json({ message: "ข้อมูลไม่ถูกต้อง" });
  }
  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) {
    return res.status(401).json({ message: "ข้อมูลไม่ถูกต้อง" });
  }
  req.session.userId = user.id;
  return res.json({ user: sanitizeUser(user) });
});

app.post("/api/logout", (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.get("/api/gallery", (req, res) => {
  const db = readDb();
  const currentUserId = req.session.userId;
  const images = db.images
    .slice()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((img) => mapImage(db, img, currentUserId));
  res.json({ images });
});

app.get("/api/my", requireAuthApi, (req, res) => {
  const db = readDb();
  const images = db.images
    .filter((img) => img.userId === req.session.userId)
    .slice()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((img) => mapImage(db, img, req.session.userId));
  res.json({ images });
});

app.post("/api/upload", requireAuthApi, (req, res) => {
  upload.single("image")(req, res, (err) => {
    if (err) {
      return res.status(400).json({ message: err.message });
    }
    if (!req.file) {
      return res.status(400).json({ message: "กรุณาเลือกไฟล์" });
    }
    const db = readDb();
    const image = {
      id: db.nextIds.image++,
      userId: req.session.userId,
      title: String(req.body.title || "").trim() || "Untitled",
      description: String(req.body.description || "").trim(),
      filename: req.file.filename,
      originalName: req.file.originalname,
      downloadCount: 0,
      likeCount: 0,
      likesBy: [],
      createdAt: new Date().toISOString()
    };
    db.images.push(image);
    writeDb(db);
    return res.json({ image: mapImage(db, image) });
  });
});

app.put("/api/image/:id", requireAuthApi, (req, res) => {
  const imageId = Number(req.params.id);
  const db = readDb();
  const image = db.images.find((img) => img.id === imageId);
  if (!image) {
    return res.status(404).json({ message: "ไม่พบรูป" });
  }
  if (image.userId !== req.session.userId) {
    return res.status(403).json({ message: "ไม่มีสิทธิ์แก้ไขรูปนี้" });
  }
  image.title = String(req.body.title || "").trim() || image.title;
  image.description = String(req.body.description || "").trim();
  writeDb(db);
  return res.json({ image: mapImage(db, image) });
});

app.delete("/api/image/:id", requireAuthApi, (req, res) => {
  const imageId = Number(req.params.id);
  const db = readDb();
  const imageIndex = db.images.findIndex((img) => img.id === imageId);
  if (imageIndex === -1) {
    return res.status(404).json({ message: "ไม่พบรูป" });
  }
  const image = db.images[imageIndex];
  const currentUser = db.users.find((u) => u.id === req.session.userId);
  const canDelete = image.userId === req.session.userId || (currentUser && currentUser.isAdmin);
  if (!canDelete) {
    return res.status(403).json({ message: "ไม่มีสิทธิ์ลบรูปนี้" });
  }
  db.images.splice(imageIndex, 1);
  writeDb(db);
  const filePath = path.join(UPLOAD_DIR, image.filename);
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
  return res.json({ ok: true });
});

app.post("/api/image/:id/download", (req, res) => {
  const imageId = Number(req.params.id);
  const db = readDb();
  const image = db.images.find((img) => img.id === imageId);
  if (!image) {
    return res.status(404).json({ message: "ไม่พบรูป" });
  }
  image.downloadCount = (image.downloadCount || 0) + 1;
  writeDb(db);
  broadcast("download", { id: imageId, downloadCount: image.downloadCount });
  return res.json({ ok: true, downloadCount: image.downloadCount });
});

app.post("/api/image/:id/like", requireAuthApi, (req, res) => {
  const imageId = Number(req.params.id);
  const db = readDb();
  const image = db.images.find((img) => img.id === imageId);
  if (!image) {
    return res.status(404).json({ message: "ไม่พบรูป" });
  }
  if (!Array.isArray(image.likesBy)) {
    image.likesBy = [];
  }
  const userId = req.session.userId;
  const index = image.likesBy.indexOf(userId);
  let liked = false;
  if (index === -1) {
    image.likesBy.push(userId);
    liked = true;
  } else {
    image.likesBy.splice(index, 1);
    liked = false;
  }
  image.likeCount = image.likesBy.length;
  writeDb(db);
  return res.json({ ok: true, likeCount: image.likeCount, liked });
});

app.post("/api/account/password", requireAuthApi, async (req, res) => {
  const currentPassword = String(req.body.currentPassword || "");
  const newPassword = String(req.body.newPassword || "");
  const confirmPassword = String(req.body.confirmPassword || "");

  if (!currentPassword || !newPassword || !confirmPassword) {
    return res.status(400).json({ message: "กรุณากรอกข้อมูลให้ครบ" });
  }

  if (newPassword.length < 6) {
    return res.status(400).json({ message: "รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร" });
  }

  if (newPassword !== confirmPassword) {
    return res.status(400).json({ message: "รหัสผ่านใหม่ไม่ตรงกัน" });
  }

  const db = readDb();
  const user = db.users.find((u) => u.id === req.session.userId);
  if (!user) {
    return res.status(404).json({ message: "ไม่พบผู้ใช้" });
  }

  const ok = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!ok) {
    return res.status(400).json({ message: "รหัสผ่านปัจจุบันไม่ถูกต้อง" });
  }

  user.passwordHash = await bcrypt.hash(newPassword, 10);
  writeDb(db);
  return res.json({ ok: true });
});

app.post("/api/account/avatar", requireAuthApi, (req, res) => {
  uploadAvatar.single("avatar")(req, res, (err) => {
    if (err) {
      return res.status(400).json({ message: err.message });
    }
    if (!req.file) {
      return res.status(400).json({ message: "กรุณาเลือกรูปโปรไฟล์" });
    }
    const db = readDb();
    const user = db.users.find((u) => u.id === req.session.userId);
    if (!user) {
      return res.status(404).json({ message: "ไม่พบผู้ใช้" });
    }
    const oldAvatar = user.avatarFilename;
    user.avatarFilename = req.file.filename;
    writeDb(db);
    if (oldAvatar) {
      const oldPath = path.join(AVATAR_DIR, oldAvatar);
      if (fs.existsSync(oldPath)) {
        fs.unlinkSync(oldPath);
      }
    }
    return res.json({ user: sanitizeUser(user) });
  });
});

app.get("/api/admin/overview", requireAdminApi, (req, res) => {
  const db = readDb();
  const users = db.users.slice().sort((a, b) => a.username.localeCompare(b.username));
  const images = db.images
    .slice()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((img) => mapImage(db, img, req.session.userId));
  res.json({ users: users.map(sanitizeUser), images });
});

app.post("/api/admin/user/:id/toggle-admin", requireAdminApi, (req, res) => {
  const userId = Number(req.params.id);
  const db = readDb();
  const user = db.users.find((u) => u.id === userId);
  if (!user) {
    return res.status(404).json({ message: "ไม่พบผู้ใช้" });
  }
  if (user.id === req.session.userId) {
    return res.status(400).json({ message: "ไม่สามารถเปลี่ยนสิทธิ์ตัวเองได้" });
  }
  user.isAdmin = !user.isAdmin;
  writeDb(db);
  return res.json({ user: sanitizeUser(user) });
});

app.delete("/api/admin/user/:id", requireAdminApi, (req, res) => {
  const userId = Number(req.params.id);
  const db = readDb();
  if (userId === req.session.userId) {
    return res.status(400).json({ message: "ไม่สามารถลบบัญชีตัวเองได้" });
  }
  const userIndex = db.users.findIndex((u) => u.id === userId);
  if (userIndex === -1) {
    return res.status(404).json({ message: "ไม่พบผู้ใช้" });
  }
  db.users.splice(userIndex, 1);
  const imagesToDelete = db.images.filter((img) => img.userId === userId);
  db.images = db.images.filter((img) => img.userId !== userId);
  writeDb(db);
  imagesToDelete.forEach((img) => {
    const filePath = path.join(UPLOAD_DIR, img.filename);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  });
  return res.json({ ok: true });
});

app.delete("/api/admin/image/:id", requireAdminApi, (req, res) => {
  const imageId = Number(req.params.id);
  const db = readDb();
  const imageIndex = db.images.findIndex((img) => img.id === imageId);
  if (imageIndex === -1) {
    return res.status(404).json({ message: "ไม่พบรูป" });
  }
  const image = db.images[imageIndex];
  db.images.splice(imageIndex, 1);
  writeDb(db);
  const filePath = path.join(UPLOAD_DIR, image.filename);
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
  return res.json({ ok: true });
});

app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api") || req.path.startsWith("/uploads")) {
    return next();
  }
  return res.render("app", { title: "Gallery" });
});

app.use((req, res) => {
  if (req.path.startsWith("/api")) {
    return res.status(404).json({ message: "ไม่พบเส้นทางนี้" });
  }
  res.status(404).render("error", { title: "404", message: "ไม่พบหน้านี้" });
});

app.use((err, req, res, next) => {
  if (req.path.startsWith("/api")) {
    return res.status(500).json({ message: err.message || "เกิดข้อผิดพลาด" });
  }
  res.status(500).render("error", {
    title: "Error",
    message: err.message || "เกิดข้อผิดพลาด"
  });
});

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
