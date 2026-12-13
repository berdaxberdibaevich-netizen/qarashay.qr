// QARASHAY menu: the single source of truth for names and prices (in sum).
// price is a number, or {M, L} for drinks sold in two sizes.
// The server recomputes every order total from this file; the browser's prices are never trusted.

const list = (prefix, names, price) =>
  names.map((name, i) => ({ id: `${prefix}-${i + 1}`, name, price }));

const ML = (M, L) => ({ M, L });
const D = ML(23000, 25000);

export const MENU = [
  {
    group: 'Еда',
    cats: [
      {
        id: 'burgers', title: 'Бургеры', items: [
          { id: 'cheeseburger', name: 'Cheeseburger', price: 40000, desc: 'Сочная говяжья котлета, сыр, свежие томаты, салат айсберг, красный лук, маринованные огурчики и фирменный соус.' },
          { id: 'hamburger', name: 'Hamburger', price: 35000, desc: 'Сочная говяжья котлета, свежие томаты, салат айсберг, красный лук, маринованные огурчики и фирменный соус.' },
          { id: 'double-hamburger', name: 'Double Hamburger', price: 50000, desc: 'Две говяжьи котлеты, свежие томаты, салат айсберг, маринованные огурчики, красный лук и фирменный соус.' },
          { id: 'double-cheeseburger', name: 'Double Cheeseburger', price: 55000, desc: 'Две говяжьи котлеты, свежие томаты, салат айсберг, маринованные огурчики, красный лук, сыр и фирменный соус.' },
          { id: 'chicken-burger', name: 'Chicken Burger', price: 35000, desc: 'Хрустящее куриное филе в панировке, свежие томаты, салат айсберг, маринованные огурчики, красный лук и фирменный соус.' },
          { id: 'bbq', name: 'BBQ', price: 45000, desc: 'Сочная котлета из мраморной говядины, сыр Чеддер, карамелизированный лук, маринованные огурцы и дымный соус Барбекю на поджаренной булочке бриошь.' },
          { id: 'diablo-burger', name: 'Diablo Burger', price: 40000, desc: 'Сочная говяжья котлета, сыр, свежие томаты, салат айсберг, красный лук, маринованные огурчики и острый соус.' },
          { id: 'fries', name: 'Фри', price: 18000, desc: '150 гр' },
        ],
      },
      {
        id: 'hotdogs', title: 'Хот-доги', items: [
          { id: 'classic-hot-dog', name: 'Classic Hot Dog', price: 20000, desc: 'Говяжья сосиска, кетчуп, мягкая горчица.' },
          { id: 'cheese-dog', name: 'Cheese Dog', price: 25000, desc: 'Говяжья сосиска в горячей булочке, щедро залитая расплавленным сыром чеддер и крошки из чипсов Лейс для идеального хруста и фирменный соус.' },
          { id: 'mexican-hot-dog', name: 'Mexican Hot Dog', price: 25000, desc: 'Для любителей пикантного: сосиска, овощная сальса (помидоры, красный лук и корнишоны), острые колечки халапеньо и фирменный соус.' },
          { id: 'royal-hot-dog', name: 'Royal Hot Dog', price: 30000, desc: 'Две сочные говяжьи сосиски в мягкой булочке, расплавленный сыр чеддер, хрустящий жареный лук, маринованные огурчики и фирменный соус.' },
        ],
      },
    ],
  },
  {
    group: 'Кофе и чай',
    cats: [
      {
        id: 'coffee', title: 'Кофе', size: 'M / L', items: [
          { id: 'espresso', name: 'Эспрессо', price: ML(16000, 18000) },
          { id: 'americano', name: 'Американо', price: 20000 },
          { id: 'flat-white', name: 'Флет Уайт', price: 23000 },
          { id: 'cappuccino', name: 'Капучино', price: D },
          { id: 'latte', name: 'Латте', price: D },
          { id: 'latte-spanish', name: 'Латте испанский', price: D },
          { id: 'latte-snickers', name: 'Латте сникерс', price: D },
          { id: 'mocha', name: 'Мокко', price: D },
        ],
      },
      { id: 'raf', title: 'Раф', size: 'L', items: list('raf', ['Раф классика', 'Раф халва', 'Раф лаванда', 'Раф с фисташкой', 'Раф фундук', 'Раф с мёдом'], 30000) },
      {
        id: 'ice-coffee', title: 'Айс кофе', size: 'L', items: [
          { id: 'ice-americano', name: 'Айс Американо', price: 20000 },
          { id: 'ice-latte', name: 'Айс Латте', price: 25000 },
          { id: 'ice-cappuccino', name: 'Айс Капучино', price: 25000 },
          { id: 'ice-raf', name: 'Айс Раф', price: 30000 },
          { id: 'ice-mocha', name: 'Айс Мокко', price: 30000 },
        ],
      },
      { id: 'bumble', title: 'Бамбл', size: 'L', items: list('bumble', ['Апельсиновый бамбл', 'Вишнёвый бамбл'], 30000) },
      { id: 'no-coffee', title: 'Не кофе', size: 'M / L', items: list('no-coffee', ['Горячий шоколад', 'Какао с маршмеллоу'], ML(25000, 30000)) },
      {
        id: 'tea', title: 'Чай', size: 'L', items: [
          { id: 'qarashay', name: 'Карашай', price: 15000 },
          { id: 'tea-green-black', name: 'Чай зел/чёрный', price: 10000 },
          { id: 'tea-lemon', name: 'Чай с лимоном', price: 12000 },
          { id: 'tea-tashkent', name: 'Ташкентский чай', price: 15000 },
          { id: 'tea-berry', name: 'Ягодный чай', price: 18000 },
          { id: 'tea-raspberry', name: 'Малиновый чай', price: 18000 },
          { id: 'tea-orange', name: 'Апельсиновый чай', price: 18000 },
          { id: 'tea-peach-mango', name: 'Персик манго чай', price: 18000 },
          { id: 'tea-fruit', name: 'Фруктовый чай', price: 20000 },
          { id: 'tea-moroccan', name: 'Марокканский чай', price: 20000 },
          { id: 'tea-sea-buckthorn', name: 'Облепиховый чай', price: 20000 },
        ],
      },
      { id: 'mojito', title: 'Мохито', size: 'L', items: list('mojito', ['Классик Мохито', 'Клубничный Мохито', 'Малиновый Мохито'], 25000) },
      { id: 'lemonade', title: 'Лимонады', size: 'L', items: list('lemonade', ['Апельсиновый', 'Ягодный', 'Манго Маракуйя', 'Манго Ананас', 'Лайм Киви', 'Персиковый', 'Тархун', 'Блю Кюрасао'], 25000) },
      { id: 'long-drinks', title: 'Лонг дринкс', size: 'L', items: list('long', ['Тропик', 'Пина колада', 'Пинк флойд', 'Голубые Гавайи'], 25000) },
      { id: 'ice-tea', title: 'Айс ти', size: 'L', items: list('ice-tea', ['Клубничный', 'Малиновый', 'Персиковый', 'Апельсиновый'], 20000) },
      { id: 'addons', title: 'Добавки', items: [{ id: 'syrup', name: 'Сироп', price: 4000 }] },
    ],
  },
  {
    group: 'Бабл ти',
    cats: [
      { id: 'bubble-tea', title: 'Бабл ти', sub: 'холодные и молочные', img: '/img/bubble.jpg', items: list('bubble', ['Классика', 'Арбуз-Виноград', 'Молоко с клубникой', 'Молочная черника', 'Какао-Банан', 'Какао-Клубника'], 40000) },
      { id: 'bubble-chai', title: 'Чай', sub: 'холодные и горячие', img: '/img/tea.jpg', items: list('bchai', ['Виноград-Малина', 'Чай Черника', 'Гуава-Клубника', 'Чай Ананас', 'Личи-Персик', 'Манго-Маракуйя'], 35000) },
      {
        id: 'matcha', title: 'Матча', img: '/img/matcha.jpg', items: [
          { id: 'matcha-latte', name: 'Матча Латте', price: 30000 },
          { id: 'ice-matcha-latte', name: 'Айс Матча Латте', price: 35000 },
          { id: 'matcha-mango', name: 'Матча Манго', price: 35000 },
          { id: 'matcha-strawberry', name: 'Матча Клубника', price: 35000 },
          { id: 'matcha-mango-passion', name: 'Манго-Маракуйя', price: 40000 },
        ],
      },
      { id: 'frappe', title: 'Фраппе', items: list('frappe', ['Фраппе Черника Шелковица', 'Фраппе Клубника Вишня'], 40000) },
      {
        id: 'milkshake', title: 'Милк-шейк', img: '/img/shake.jpg', items: [
          { id: 'shake-cream', name: 'Сливочный', price: 25000 },
          { id: 'shake-banana', name: 'Банановый', price: 30000 },
          { id: 'shake-strawberry', name: 'Клубничный', price: 30000 },
          { id: 'shake-bubblegum', name: 'Бабл Гам', price: 30000 },
          { id: 'shake-raffaello', name: 'Рафаэлло', price: 35000 },
          { id: 'shake-snickers', name: 'Сникерс', price: 35000 },
          { id: 'shake-oreo', name: 'Орео', price: 35000 },
        ],
      },
    ],
  },
];

const INDEX = new Map();
for (const g of MENU) for (const c of g.cats) for (const it of c.items) {
  if (INDEX.has(it.id)) throw new Error(`duplicate menu id ${it.id}`);
  INDEX.set(it.id, { ...it, cat: c.title });
}

export const findItem = (id) => INDEX.get(id);

// Price of one unit, or null when the size does not fit the item.
export function unitPrice(item, size) {
  if (typeof item.price === 'number') return size ? null : item.price;
  return size === 'M' || size === 'L' ? item.price[size] : null;
}
