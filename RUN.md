# Szybkie uruchomienie całości (z obrazkami)

## 1. Pobranie najnowszego `main` i zależności

```bash
git pull origin main
npm install
```

*(Jeśli nie masz jeszcze pliku `.env`, skopiuj go z przykładu: `cp .env.example .env`)*

## 2. Baza danych i migracje

```bash
docker compose up -d db
npm run build -w @promo/shared
npm run db:migrate
```

## 3. Pobranie ofert i obrazków (jednorazowo / do odświeżenia danych)

```bash
npm run offers:blix -- --store biedronka --persist
npm run offers:blix -- --store lidl --persist
npm run offers:images
npm run offers:match-images
```

*(Opcjonalnie, jeśli potrzebujesz też warunków promocji: `npm run offers:conditions`)*

## 4. Odpalenie API i Frontendu (w osobnych terminalach)

Terminal 1 (API — `http://localhost:3000`):
```bash
npm run dev:api
```

Terminal 2 (Web — `http://localhost:5173`):
```bash
npm run dev:web
```

---

## Alternatywnie: wszystko w Dockerze

```bash
docker compose up --build
```
- Web: `http://localhost:8080`
- API: `http://localhost:3000/api/health`
