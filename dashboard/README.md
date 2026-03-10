# 📊 Email Engine Dashboard

واجهة إدارة متكاملة لنظام إرسال البريد الإلكتروني الجماعي.

## ✨ المميزات

### 📈 لوحة المعلومات الرئيسية (Dashboard)
- إحصائيات حية (Real-time Stats)
- Open Rate & Click Rate
- Queue Status Visualization
- SMTP Health Monitoring

### 📧 إدارة الحملات (Campaigns)
- قائمة الحملات مع Progress Bar
- إيقاف/استئناف الحملات
- تفاصيل كاملة لكل حملة
- Charts & Analytics

### 🖥️ صحة SMTP (SMTP Health)
- Health Score لكل سيرفر (0-100)
- Cooldown Status
- Consecutive Failures
- Toggle On/Off

### 📊 Analytics
- Timeline Charts
- Device Breakdown (Mobile/Desktop/Tablet)
- Browser Statistics
- Geographic Data

## 🚀 التشغيل

```bash
cd dashboard

# تثبيت Dependencies
npm install

# تشغيل Development Server
npm run dev

# البناء للإنتاج
npm run build
```

## 📁 هيكل المشروع

```
dashboard/
├── src/
│   ├── components/
│   │   ├── Layout.tsx          # Sidebar + Navigation
│   │   ├── StatsCard.tsx       # بطاقات الإحصائيات
│   │   ├── CampaignList.tsx    # قائمة الحملات
│   │   ├── SMTPStatus.tsx      # حالة SMTP
│   │   └── Charts.tsx          # الرسوم البيانية
│   ├── pages/
│   │   ├── Dashboard.tsx       # الصفحة الرئيسية
│   │   └── CampaignDetail.tsx  # تفاصيل الحملة
│   ├── hooks/
│   │   ├── useCampaigns.ts     # React Query hooks
│   │   └── useSystem.ts        # System health hooks
│   ├── services/
│   │   └── api.ts              # API calls
│   └── types/
│       └── index.ts            # TypeScript types
├── package.json
├── vite.config.ts
└── tailwind.config.js
```

## 🎨 التقنيات المستخدمة

- **React 18** - UI Framework
- **TypeScript** - Type Safety
- **Tailwind CSS** - Styling
- **Recharts** - Charts & Graphs
- **React Query** - Data Fetching
- **React Router** - Navigation
- **Lucide React** - Icons

## 🔌 API Integration

يتصل Dashboard تلقائيًا بالـ Backend عبر:

```typescript
// Proxy في vite.config.ts
proxy: {
  '/api': 'http://localhost:3000',
  '/metrics': 'http://localhost:3000'
}
```

## 📱 Responsive Design

- Desktop: Sidebar + Main Content
- Tablet: Collapsible Sidebar
- Mobile: Bottom Navigation

---

**جاهز للاستخدام!** 🎉
