// Календарь-виджет для Scriptable
//
// Адрес, где лежат картинки (со слешем на конце):
const SITE = "https://raw.githubusercontent.com/MarinaTov/calendar/main/";

const FIRST_DAY = "2026-12-29"; // первая картинка; до этого дня показываем её же
const DAYS_AHEAD = 3;           // на сколько дней вперёд сохранять картинки
const RECHECK_HOURS = 12;       // как часто проверять, не заменили ли картинку
const SPLIT = true;             // собирать виджет из частей для чёткости; false: одной картинкой

// Какая часть картинки видна в виджете (доли высоты).
// Пустой верх обрезан; в полном размере картинка видна целиком.
const CROP_DAY = { top: 0.200, bottom: 0.947 };
const TRIM_SIDE = 0.008; // убирает тонкую светлую линию по краям

// ---------- Даты ----------

function dayName(date) {
  const p = n => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

function shiftDay(date, days) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function fileFor(date) {
  const name = dayName(date);
  return (name < FIRST_DAY ? FIRST_DAY : name) + ".png";
}

// ---------- Загрузка и хранение на телефоне ----------

const fm = FileManager.local();
const dir = fm.joinPath(fm.documentsDirectory(), "picture-calendar");
if (!fm.fileExists(dir)) fm.createDirectory(dir, true);

async function download(file) {
  const req = new Request(SITE + file);
  req.timeoutInterval = 10;
  const data = await req.load();
  if (req.response.statusCode !== 200 || !Image.fromData(data)) {
    throw new Error("Нет картинки " + file);
  }
  fm.write(fm.joinPath(dir, file), data);
}

async function getImage(file) {
  const path = fm.joinPath(dir, file);
  const saved = fm.fileExists(path);
  const ageHours = saved ? (Date.now() - fm.modificationDate(path).getTime()) / 3600000 : Infinity;
  if (ageHours > RECHECK_HOURS) {
    try {
      await download(file);
    } catch (e) {
      console.log(String(e)); // нет сети или файла: берём сохранённую, если есть
    }
  }
  return fm.fileExists(path) ? fm.readImage(path) : null;
}

async function prepareNextDays(today) {
  const keep = [fileFor(today)];
  for (let i = 1; i <= DAYS_AHEAD; i++) {
    const file = fileFor(shiftDay(today, i));
    if (keep.includes(file)) continue;
    keep.push(file);
    if (fm.fileExists(fm.joinPath(dir, file))) continue;
    try {
      await download(file);
    } catch (e) {
      console.log(String(e));
      break;
    }
  }
  for (const old of fm.listContents(dir)) {
    if (!keep.includes(old)) fm.remove(fm.joinPath(dir, old));
  }
}

// ---------- Картинка для виджета ----------

// sharp = true: размер в пунктах экрана, а точек в 2–3 раза больше.
// Scriptable сжимает в виджете картинки больше ~500 по стороне, поэтому
// готовую картинку делаем именно так, иначе она расплывается.
function canvas(width, height, sharp = false) {
  const ctx = new DrawContext();
  ctx.size = new Size(width, height);
  ctx.respectScreenScale = sharp;
  ctx.opaque = true;
  return ctx;
}

function cut(img, x, y, width, height) {
  const ctx = canvas(width, height);
  ctx.drawImageAtPoint(img, new Point(-x, -y));
  return ctx.getImage();
}

// Точные размеры виджетов в пунктах (Apple HIG): по ширине и высоте экрана.
// [сторона маленького, ширина и высота среднего, ширина и высота большого]
const WIDGET_SIZES = {
  "430x932": [170, 364, 170, 364, 382],
  "428x926": [170, 364, 170, 364, 382],
  "414x896": [169, 360, 169, 360, 379],
  "414x736": [159, 348, 157, 348, 357],
  "393x852": [158, 338, 158, 338, 354],
  "390x844": [158, 338, 158, 338, 354],
  "375x812": [155, 329, 155, 329, 345],
  "375x667": [148, 321, 148, 321, 324],
  "360x780": [155, 329, 155, 329, 345],
};

function widgetSize(family) {
  const s = Device.screenSize();
  const key = `${Math.min(s.width, s.height)}x${Math.max(s.width, s.height)}`;
  const known = WIDGET_SIZES[key];
  const [a, mw, mh, lw, lh] = known || WIDGET_SIZES["430x932"];
  if (family === "small") return { W: a, H: a, exact: !!known };
  if (family === "medium") return { W: mw, H: mh, exact: !!known };
  if (family === "extraLarge") return { W: 499, H: 237, exact: false };
  return { W: lw, H: lh, exact: !!known };
}

// Готовит картинку и возвращает функцию, которая рисует любой её кусок
function preparePicture(img, crop, W, H) {
  const iw = img.size.width;
  const ih = img.size.height;
  const x = Math.round(iw * TRIM_SIDE);
  const y = Math.round(ih * crop.top);
  const w = iw - 2 * x;
  const h = Math.round(ih * (crop.bottom - crop.top));
  const main = cut(img, x, y, w, h);
  // кусочек чистого фона сверху: им заполняются поля
  const back = cut(img, Math.round(iw * 0.4), Math.round(ih * 0.06), 60, 60);
  const scale = Math.min(W / w, H / h);
  const left = (W - w * scale) / 2;
  const top = (H - h * scale) / 2;

  const piece = (px, py, pw, ph) => {
    const ctx = canvas(pw, ph, true);
    ctx.drawImageInRect(back, new Rect(-10, -10, pw + 20, ph + 20));
    ctx.drawImageInRect(main, new Rect(left - px, top - py, w * scale, h * scale));
    return ctx.getImage();
  };
  return { back, piece };
}

function fillWidget(widget, img, crop, family) {
  const { W, H, exact } = widgetSize(family);
  const { back, piece } = preparePicture(img, crop, W, H);
  // куски не больше 480 точек, чтобы Scriptable их не сжимал
  const part = 480 / Device.screenScale();
  const cols = Math.ceil(W / part);
  const rows = Math.ceil(H / part);

  if (!SPLIT || !exact || cols * rows === 1) {
    widget.backgroundImage = piece(0, 0, W, H);
    return;
  }
  widget.backgroundImage = back;
  widget.setPadding(0, 0, 0, 0);
  widget.spacing = 0;
  const table = widget.addStack();
  table.layoutVertically();
  table.spacing = 0;
  table.size = new Size(W, H);
  const edge = (total, i, n) => Math.round((total * i) / n);
  for (let r = 0; r < rows; r++) {
    const y0 = edge(H, r, rows);
    const ph = edge(H, r + 1, rows) - y0;
    const row = table.addStack();
    row.layoutHorizontally();
    row.spacing = 0;
    row.size = new Size(W, ph);
    for (let c = 0; c < cols; c++) {
      const x0 = edge(W, c, cols);
      const pw = edge(W, c + 1, cols) - x0;
      row.addImage(piece(x0, y0, pw, ph)).imageSize = new Size(pw, ph);
    }
  }
}

function buildWidget(img, file, family, today) {
  const widget = new ListWidget();
  if (img) {
    fillWidget(widget, img, CROP_DAY, family);
  } else {
    widget.backgroundColor = new Color("#6580BF");
    const text = widget.addText(SITE.includes("ВАШЕ-ИМЯ") ? "Впишите адрес сайта в скрипт" : "Не удалось загрузить картинку");
    text.textColor = Color.white();
    text.centerAlignText();
  }
  // нажатие запускает этот же скрипт, и он открывает картинку целиком
  widget.url = URLScheme.forRunningScript();
  // обновиться после полуночи, а если картинки нет, попробовать через 30 минут
  const midnight = shiftDay(today, 1);
  widget.refreshAfterDate = img ? midnight : new Date(Math.min(Date.now() + 1800000, midnight.getTime()));
  return widget;
}

// ---------- Запуск ----------

const today = new Date();
const file = fileFor(today);
const img = await getImage(file);

if (config.runsInWidget) {
  Script.setWidget(buildWidget(img, file, config.widgetFamily, today));
  if (img) await prepareNextDays(today);
} else if (img) {
  await QuickLook.present(img, true);
  await prepareNextDays(today);
} else {
  const alert = new Alert();
  alert.title = "Картинка не загрузилась";
  alert.message = `Проверьте интернет и адрес в скрипте:\n${SITE}${file}`;
  alert.addAction("Понятно");
  await alert.present();
}
Script.complete();
