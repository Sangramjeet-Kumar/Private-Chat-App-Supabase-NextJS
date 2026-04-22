<div align="center">
  <img src="https://raw.githubusercontent.com/lucide-icons/lucide/main/icons/message-square-text.svg" alt="PrivyChat Logo" width="80" height="80">
  <h1 align="center">PrivyChat</h1>
  <p align="center">
    <strong>A clean, modern private 1:1 realtime chat application.</strong>
  </p>

  <p align="center">
    <a href="#features">Features</a> •
    <a href="#tech-stack">Tech Stack</a> •
    <a href="#getting-started">Getting Started</a> •
    <a href="#database-schema">Database</a>
  </p>
</div>

---

PrivyChat is a premium, fully responsive private messaging app. It ensures privacy by requiring users to send and accept friend requests by username before starting a conversation, similar to Discord or LinkedIn.

## ✨ Features

- **🔒 Private by Design**: Send a friend request by username to initiate contact. You control who can message you.
- **⚡ Real-time Messaging**: Instant message delivery using Supabase Realtime subscriptions.
- **💻 Fully Responsive**: A seamless experience across devices, featuring a static desktop sidebar and a smooth mobile slide-out drawer.
- **🎨 Premium Dark Mode**: Beautiful, deep violet-tinted dark mode with custom gradient accents and glow effects.
- **👀 Presence & Typing**: See when your friends are online and when they are typing in real-time.
- **✅ Read Receipts**: Message delivery and seen indicators.
- **😊 Emoji Reactions**: Tap to react to messages with emojis.
- **🛡️ Secure**: Built on Supabase Auth with strict Row Level Security (RLS) policies and Server Actions.

## 🛠️ Tech Stack

- **Framework**: [Next.js 15](https://nextjs.org/) (App Router, Server Actions)
- **Language**: [TypeScript](https://www.typescriptlang.org/)
- **Styling**: [Tailwind CSS v4](https://tailwindcss.com/)
- **UI Components**: [shadcn/ui](https://ui.shadcn.com/) (Radix UI)
- **Backend & Database**: [Supabase](https://supabase.com/) (PostgreSQL)
- **Auth**: `@supabase/ssr`
- **Icons**: [Lucide React](https://lucide.dev/)

## 🚀 Getting Started

### 1. Clone the repository

```bash
git clone https://github.com/Sangramjeet-Kumar/Private-Chat-App-Supabase-NextJS.git
cd Private-Chat-App-Supabase-NextJS
```

### 2. Install dependencies

```bash
npm install
# or
yarn install
```

### 3. Setup Supabase

1. Create a new project on [Supabase](https://supabase.com/).
2. Go to the SQL Editor in your Supabase dashboard.
3. Copy the contents of `supabase-reset.sql` from this repository and run it to set up all tables, RPC functions, and Row Level Security (RLS) policies.
4. *Note: For testing, you may want to disable "Confirm email" in Supabase Auth > Providers > Email.*

### 4. Configure Environment Variables

Create a `.env.local` file in the root directory and add your Supabase credentials:

```env
NEXT_PUBLIC_SUPABASE_URL=your_supabase_project_url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key
```

### 5. Run the development server

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result. The app will automatically redirect you to the login page.

## 🗄️ Database Schema & RLS

The database relies on strict Row Level Security (RLS) to ensure privacy. Key tables include:

- `profiles`: Stores username, full name, and avatar.
- `friend_requests`: Tracks pending, accepted, and rejected connections.
- `chats`: Represents a 1:1 conversation instance.
- `chat_participants`: Junction table mapping users to their authorized chats.
- `messages`: Stores chat history with seen receipts.

*Note: Friend request acceptance is handled atomically via a Postgres `SECURITY DEFINER` function (`accept_friend_request`) to prevent race conditions and duplicate chats.*

## 📄 License

This project is open-source and available under the [MIT License](LICENSE).
