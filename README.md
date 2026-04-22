# PrivyChat - Private 1:1 Realtime Chat App

**A clean, modern private messaging app** built with Next.js 15 + Supabase (Auth, Postgres, Realtime, Storage) + deployed on AWS.

Users must **send a friend request by username** before they can chat — exactly like WhatsApp + LinkedIn.

---

## 🚀 Current Project Status (Already Done)

- Next.js 15 (App Router) + TypeScript + Tailwind CSS + shadcn/ui (Nova preset)
- Supabase project connected (`.env.local` with publishable key)
- Full database schema + RLS policies already created and run in Supabase
- `@supabase/ssr` setup (client, server, middleware)
- Login/Signup page (`app/login/page.tsx`)
- Basic middleware for protected routes
- Packages installed: `@supabase/supabase-js`, `@supabase/ssr`, `lucide-react`, `date-fns`, `sonner`
- PWA-ready structure

**Next to build:**
- Auto profile creation after signup
- Dashboard with friend requests + active chats
- Real-time 1:1 chat with message history, typing indicators, presence, reactions, read receipts
- Mobile-first responsive UI + PWA manifest
- Profile photo upload (avatars bucket)

---

## STEP 1: Use This Master Prompt with Your AI Code Editor

**Copy and paste the entire block below** into Cursor, Claude Projects, Antigravity, Windsurf, or any AI code editor.

```markdown
You are an expert full-stack Next.js + Supabase developer.

### CURRENT PROJECT STATE (IMPORTANT - DO NOT RECREATE THESE)
- Project is already created as "privychat" with Next.js 15 App Router + TypeScript + Tailwind + shadcn/ui (Nova preset)
- shadcn components are initialized in `components/ui/`
- Supabase schema + all RLS policies are already created in the database
- `.env.local` exists with `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` (publishable key)
- `lib/supabase/client.ts`, `server.ts`, and `middleware.ts` + `lib/supabase/middleware.ts` are already created and working
- `app/login/page.tsx` is already implemented
- Build succeeds (`npm run build` works)

Do **NOT** recreate the above files. Continue from here.

### PROJECT GOAL
Build a **private 1:1 realtime chat app** called **PrivyChat** where users must send a friend request by username before chatting.

### TECH STACK (stick to this)
- Next.js 15 App Router + Server Components where possible
- TypeScript (strict mode)
- Tailwind + shadcn/ui only (use existing components + add new ones with `npx shadcn@latest add ...` if needed)
- @supabase/ssr for auth
- lucide-react for icons
- date-fns for time formatting
- sonner for toasts

### CORE FEATURES TO IMPLEMENT NOW
1. **Profiles** (after signup)
   - Auto-create profile with username (unique), full_name, avatar_url
   - Profile photo upload to Supabase Storage bucket "avatars"

2. **Friend Request System**
   - Dashboard: "Add friend" input (search by username)
   - List of sent requests and incoming requests (Accept/Reject buttons)
   - On accept → automatically create chat + add both users to `chat_participants`

3. **Dashboard** (`app/dashboard/page.tsx`)
   - Sidebar (desktop) / drawer (mobile) showing active chats with last message preview + unread count
   - Section for incoming friend requests
   - "Add friend by username" form

4. **Chat System** (`app/chat/[chatId]/page.tsx`)
   - Real-time messaging (Supabase subscriptions)
   - Message history on load
   - Text messages only (no files in chat for now)
   - Message reactions (❤️ 👍 😂 etc.)
   - Read receipts (`seen_at`)
   - Online status (Supabase Presence)
   - Typing indicators (Supabase Broadcast)

5. **UI/UX Requirements**
   - Fully mobile-first + responsive (excellent on Android)
   - Dark mode (Tailwind `dark:`)
   - Sidebar on desktop → bottom nav / drawer on mobile
   - Beautiful modern chat bubbles
   - PWA manifest (`app/manifest.ts`) for Android install

### FOLDER STRUCTURE TO FOLLOW
app/
├── login/page.tsx                  (already done)
├── (protected)/
│   ├── layout.tsx
│   ├── dashboard/page.tsx
│   └── chat/[chatId]/page.tsx
lib/
├── supabase/
│   ├── client.ts
│   ├── server.ts
│   └── middleware.ts               (already done)
├── types.ts
components/
├── ui/ (shadcn)
├── ChatList.tsx
├── ChatWindow.tsx
├── MessageBubble.tsx
├── FriendRequestList.tsx
├── PresenceIndicator.tsx
├── TypingIndicator.tsx

### DATABASE SCHEMA (already created in Supabase - DO NOT RECREATE)
    -- Enable necessary extensions
create extension if not exists "uuid-ossp";

-- 1. Profiles table
create table profiles (
  id uuid references auth.users on delete cascade primary key,
  username text unique not null,
  full_name text,
  avatar_url text,
  updated_at timestamp with time zone default now()
);

-- 2. Friend Requests
create table friend_requests (
  id uuid default gen_random_uuid() primary key,
  sender_id uuid references auth.users not null,
  receiver_id uuid references auth.users not null,
  status text default 'pending' check (status in ('pending', 'accepted', 'rejected')),
  created_at timestamp with time zone default now(),
  unique(sender_id, receiver_id)
);

-- 3. Chats (1:1 only)
create table chats (
  id uuid default gen_random_uuid() primary key,
  created_at timestamp with time zone default now()
);

-- 4. Chat Participants
create table chat_participants (
  chat_id uuid references chats(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  primary key (chat_id, user_id)
);

-- 5. Messages (text only)
create table messages (
  id uuid default gen_random_uuid() primary key,
  chat_id uuid references chats(id) on delete cascade not null,
  sender_id uuid references auth.users not null,
  content text not null,
  created_at timestamp with time zone default now(),
  seen_at timestamp with time zone
);

-- Enable Realtime
alter publication supabase_realtime add table messages, friend_requests, chat_participants, profiles;

-- Row Level Security (RLS) - VERY IMPORTANT
alter table profiles enable row level security;
alter table friend_requests enable row level security;
alter table chats enable row level security;
alter table chat_participants enable row level security;
alter table messages enable row level security;

-- Profiles policies
create policy "Users can view own profile" on profiles for select using (auth.uid() = id);
create policy "Users can update own profile" on profiles for update using (auth.uid() = id);
create policy "Users can insert own profile" on profiles for insert with check (auth.uid() = id);

-- Friend requests policies
create policy "Users can view own friend requests" on friend_requests 
  for select using (auth.uid() = sender_id or auth.uid() = receiver_id);
create policy "Users can insert friend requests" on friend_requests 
  for insert with check (auth.uid() = sender_id);

-- Chat participants policies
create policy "Users can view their chats" on chat_participants 
  for select using (auth.uid() = user_id);

-- Messages policies
create policy "Users can view messages in their chats" on messages 
  for select using (
    exists (
      select 1 from chat_participants cp 
      where cp.chat_id = messages.chat_id 
      and cp.user_id = auth.uid()
    )
  );

create policy "Users can insert messages in their chats" on messages 
  for insert with check (
    exists (
      select 1 from chat_participants cp 
      where cp.chat_id = messages.chat_id 
      and cp.user_id = auth.uid()
    )
  );

