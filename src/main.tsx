import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './lib/supabase';
import { loadProfiles, type Profile } from './lib/data';
import { TopBar, Note } from './ui/Chrome';
import { Notifier } from './ui/Notifier';
import { Login } from './pages/Login';
import { InTray } from './pages/InTray';
import { NewProposal } from './pages/NewProposal';
import { ProposalPage } from './pages/ProposalPage';
import { ClientProposal } from './pages/ClientProposal';
import './styles.css';

function Team() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [people, setPeople] = useState<Map<string, Profile> | null>(null);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) return setPeople(null);
    loadProfiles().then(setPeople).catch((e) => setProblem(String(e.message ?? e)));
  }, [session?.user.id]);

  if (!supabase) {
    return (
      <main className="frame" style={{ paddingTop: '10vh' }}>
        <Note title="This build is missing its Supabase settings.">
          <span>Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY, then rebuild.</span>
        </Note>
      </main>
    );
  }
  if (session === undefined) return null;
  if (!session) return <Login />;
  if (problem) return <main className="frame" style={{ paddingTop: '10vh' }}><Note title="Could not load the team list.">{problem}</Note></main>;
  if (!people) return null;
  const me = people.get(session.user.id);
  if (!me) {
    return (
      <main className="frame" style={{ paddingTop: '10vh' }}>
        <Note title="This account is not on the proposals team.">
          <span>Ask the admin to add you. </span>
          <button className="btn quiet" onClick={() => supabase?.auth.signOut()}>Sign out</button>
        </Note>
      </main>
    );
  }
  return (
    <div className="frame">
      <TopBar me={me} />
      <Notifier me={me} people={people} />
      <Routes>
        <Route path="/" element={<InTray me={me} people={people} />} />
        <Route path="/new" element={<NewProposal me={me} />} />
        <Route path="/proposals/:id" element={<ProposalPage me={me} people={people} />} />
        <Route path="/proposals/:id/preview" element={<ClientProposal preview />} />
        <Route path="*" element={<Note title="Page not found." />} />
      </Routes>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/p/:token" element={<ClientProposal />} />
        <Route path="*" element={<Team />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
