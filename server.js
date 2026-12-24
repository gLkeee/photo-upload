const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const QRCode = require('qrcode');

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PWD || 'mysecret123'; // 🔐 Смените!

// Количество "комнат"
const ROOMS = [1, 2, 3, 4, 5];

// Создаём папки для каждой комнаты
ROOMS.forEach(room => {
  const dir = path.join(__dirname, 'uploads', `room${room}`);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

// Настройка multer
// Разрешённые расширения (добавлены документы)
const ALLOWED_EXTENSIONS = [
  // Изображения
  'jpg', 'jpeg', 'png', 'gif', 'heic', 'heif', 'webp', 'bmp', 'svg',
  // Видео
  'mp4', 'mov', 'avi', 'webm', 'mkv', '3gp',
  // Документы Office
  'ppt', 'pptx', 'doc', 'docx', 'xls', 'xlsx',
  // Прочие документы
  'pdf', 'txt', 'rtf', 'csv',
  // Архивы
  'zip', 'rar', '7z', 'tar', 'gz'
];

// Мим-типы (для дополнительной проверки)
const ALLOWED_MIMES = [
  'image/', 'video/', 'audio/',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain', 'text/csv',
  'application/zip', 'application/x-rar-compressed', 'application/x-7z-compressed',
  'application/octet-stream' // ⚠️ fallback: многие ОС отдают этот mime для pptx/docx
];

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const room = req.params.room;
    cb(null, path.join(__dirname, 'uploads', `room${room}`));
  },
  filename: (req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1e6);
    const ext = path.extname(file.originalname);
    cb(null, `file-${unique}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 200 * 1024 * 1024 }, // ⬆️ увеличили до 200 МБ (pptx с видео бывают большими)
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().replace('.', '');
    const extOk = ALLOWED_EXTENSIONS.includes(ext);
    const mimeOk = ALLOWED_MIMES.some(m => file.mimetype.startsWith(m) || file.mimetype === m);
    
    if (extOk && mimeOk) {
      cb(null, true);
    } else if (extOk) {
      // Если расширение правильное, но mime неизвестен — всё равно пропускаем
      // (iOS/Android иногда отдают странные mime для .pptx)
      cb(null, true);
    } else {
      cb(new Error(`Формат .${ext} не поддерживается. Разрешены: ${ALLOWED_EXTENSIONS.join(', ')}`));
    }
  }
});

app.get('/', async (req, res) => {
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  let html = `<html><head><meta charset="utf-8"><title>QR-коды</title>
    <style>body{font-family:sans-serif;text-align:center;padding:20px;background:#f4f6f9;}
    .room{display:inline-block;margin:16px;padding:20px;background:#fff;border:1px solid #ddd;
    border-radius:14px;vertical-align:top;box-shadow:0 2px 10px rgba(0,0,0,0.06);}
    img{max-width:220px;} a{color:#667eea;font-weight:600;}</style></head>
    <body><h1>📸 QR-коды для загрузки фото</h1>
    <p style="color:#777">Наведите камеру телефона на нужный код</p>`;
  for (const room of ROOMS) {
    const url = `${baseUrl}/room/${room}`;
    const qr = await QRCode.toDataURL(url, { width: 220 });
    html += `<div class="room"><h3>Комната ${room}</h3>
      <img src="${qr}"><br>
      <small><a href="/room/${room}">${url}</a></small>
      <br><button onclick="window.open('/qr/${room}')">🖨️ Печать</button>
      </div>`;
  }
  html += `<hr><p><a href="/admin?pwd=${ADMIN_PASSWORD}">🖥️ Открыть админ-панель</a></p></body></html>`;
  res.send(html);
});

app.use(express.static('public'));
app.use('/uploads', express.static('uploads'));


// 📱 Страница загрузки
app.get('/room/:room', (req, res) => {
  const room = req.params.room;
  if (!ROOMS.includes(parseInt(room))) return res.status(404).send('Комната не найдена');
  res.sendFile(path.join(__dirname, 'public', 'upload.html'));
});

// 📤 Загрузка файла
app.post('/upload/:room', (req, res) => {
  upload.array('files', 20)(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ error: 'Файл слишком большой (макс. 100 МБ)' });
      }
      return res.status(400).json({ error: err.message });
    }
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: 'Файлы не выбраны' });
    }
    res.json({
      success: true,
      count: req.files.length,
      files: req.files.map(f => f.filename)
    });
  });
});

// 🖥️ Страница админки
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// 📡 API: список файлов
app.get('/api/files', (req, res) => {
  const pwd = req.query.pwd;
  if (pwd !== ADMIN_PASSWORD) return res.status(403).json({ error: 'Неверный пароль' });

  const result = {};
  ROOMS.forEach(room => {
    const dir = path.join(__dirname, 'uploads', `room${room}`);
    if (fs.existsSync(dir)) {
      result[`room${room}`] = fs.readdirSync(dir).map(file => {
        const stats = fs.statSync(path.join(dir, file));
        return {
          name: file,
          url: `/uploads/room${room}/${file}`,
          size: (stats.size / 1024 / 1024).toFixed(2) + ' МБ',
          date: stats.mtime.toLocaleString('ru-RU'),
          isVideo: /\.(mp4|mov|avi|webm)$/i.test(file)
        };
      });
    } else {
      result[`room${room}`] = [];
    }
  });
  res.json(result);
});

// 🗑️ API: удаление файла
app.delete('/api/file', express.json(), (req, res) => {
  if (req.query.pwd !== ADMIN_PASSWORD) return res.status(403).json({ error: 'Нет доступа' });
  const filePath = path.join(__dirname, req.body.path);
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
    res.json({ success: true });
  } else {
    res.status(404).json({ error: 'Файл не найден' });
  }
});

// 📷 QR-код для конкретной комнаты
app.get('/qr/:room', async (req, res) => {
  const room = req.params.room;
  const baseUrl = req.query.host || `${req.protocol}://${req.get('host')}`;
  const url = `${baseUrl}/room/${room}`;
  const qr = await QRCode.toDataURL(url, { width: 400, margin: 2 });
  res.send(`<html><body style="text-align:center;font-family:sans-serif;padding:40px;">
    <h2>Комната ${room}</h2>
    <img src="${qr}" style="max-width:400px;"><br>
    <p>${url}</p>
    <button onclick="window.print()">🖨️ Распечатать</button>
  </body></html>`);
});

app.listen(PORT, () => {
  console.log(`✅ Сервер запущен: http://localhost:${PORT}`);
  console.log(`📱 Страницы загрузки: http://localhost:${PORT}/room/1 ... /room/5`);
  console.log(`🖥️ Админка: http://localhost:${PORT}/admin?pwd=${ADMIN_PASSWORD}`);
  console.log(`📷 Все QR-коды: http://localhost:${PORT}/`);
});
