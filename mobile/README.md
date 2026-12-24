# Север · Допуск (мобильное приложение)

Мобильный клиент корпоративного портала «Север · Допуск» на **Expo + React Native + TypeScript** с поддержкой светлой и тёмной темы, всех ролей и нового единого отдела ИБ (10 юрлиц холдинга «Северный меридиан»: `АО`, `УП`, `СВ`, `ЦФ`, `ФН`, `ПР`, `ПЛ`, `ВК`, `ЛГ`, `ЮР`).

## Установка и запуск

```bash
cd sever/mobile
npm install --no-audit --no-fund
npx expo start
```

- Для запуска на Android-эмуляторе: `npx expo start --android`
- Для запуска на iOS-симуляторе: `npx expo start --ios`
- Для веб-превью: `npx expo start --web`
- Проверка типов: `npx tsc --noEmit`

## Сборка APK / IPA через EAS Build

```bash
npm install -g eas-cli
eas login
eas build:configure
# Android APK (preview)
eas build -p android --profile preview
# iOS IPA
eas build -p ios --profile production
```

## Реализованные разделы

1. **Вход и безопасность (`src/screens/LoginScreen.tsx`)**
   - Логин / пароль + 2FA (`TOTP` или аппаратный ключ FIDO2, **без email-OTP**)
   - Индикатор WireGuard VPN (`portal.sever.net`)
   - Переключатель **Демо-режим** / **Реальный API** (`https://portal.sever.net/api/v1/`)
   - Биометрический/PIN-лок при возврате из фона (`src/components/LockScreen.tsx`, `src/utils/biometricLock.ts`, демо-PIN: `1408`)
2. **Глобальный переключатель компаний (`src/components/OrgSwitcher.tsx`)**
   - Для роли **ИБ (`security`)** по умолчанию выбран режим **«Все компании» (`all`)** с бейджами `orgCode` на каждой карточке
   - Переключение на любую из 10 компаний холдинга без переавторизации
3. **Колокольчик уведомлений 48 ч (`src/components/NotificationsModal.tsx`)**
   - Бейдж непрочитанных, кнопка «Прочитать все» с `Idempotency-Key`, бейдж компании в режиме `all`
4. **Экраны**
   - **Дашборд** (`DashboardScreen.tsx`): адаптивные KPI для Директора, HR, ИБ (режим ФНС, SLA-таймер, закрытие задач увольнения, **0 приватных VPN-ключей**, **без участия в МЧД**), Руководителя отдела
   - **МЧД и заявки** (`MandatesScreen.tsx`): маршрут `Сотрудник → Руководитель отдела → Юрист → Директор → ФНС → Архив`, карточка `holderInfo` без ИНН/СНИЛС, кнопка «Связаться», возврат напрямую сотруднику, **запрет перевыпуска действующей МЧД**, создание заявки, `managerNote`, подпись директором
   - **Архив и печати** (`ArchiveAndSealsScreen.tsx`): 5 категорий архива + 4-этапный учёт физических печатей
   - **Сотрудники и увольнения Т-8** (`PeopleAndDismissalScreen.tsx`): «В штате / На увольнении», чек-лист и прогресс-бар Т-8, закрытая форма АДВ-2 без изменения СНИЛС
   - **Журнал событий ИБ** (`AuditScreen.tsx`): фильтры по поиску, категории, актёру, дате; бейдж юрлица; append-only (HTTP 405)
   - **Н.И.К.А** (`AssistantScreen.tsx`): многоходовый чат, стартовое приветствие, кнопка «Отправить», сценарий УПД, кликабельные дедуплицированные источники без `KB-…`/`LAW-…`
   - **Профиль и настройки** (`ProfileScreen.tsx`): роль, компания, тема, статус 2FA, биометрия/PIN, выход

## Структура

```text
sever/mobile/
├── App.tsx
├── app.json
├── index.ts
├── package.json
├── tsconfig.json
└── src/
    ├── api/client.ts
    ├── components/
    │   ├── AppChrome.tsx
    │   ├── LockScreen.tsx
    │   ├── NotificationsModal.tsx
    │   ├── OrgSwitcher.tsx
    │   ├── SeverMark.tsx
    │   └── ui.tsx
    ├── context/AppContext.tsx
    ├── data/mock.ts
    ├── screens/
    │   ├── ArchiveAndSealsScreen.tsx
    │   ├── AssistantScreen.tsx
    │   ├── AuditScreen.tsx
    │   ├── DashboardScreen.tsx
    │   ├── LoginScreen.tsx
    │   ├── MandatesScreen.tsx
    │   ├── PeopleAndDismissalScreen.tsx
    │   └── ProfileScreen.tsx
    ├── theme/tokens.ts
    ├── types/models.ts
    └── utils/biometricLock.ts
```
