/* =====================================================================
   GUDE Apps – zentrale Konfiguration. EINE Stelle für alle Apps.
   Plattform = Supabase-Projekt „bjcxsnkeahymlalpwugl“ (das bisherige Fitness-Projekt).

   supabaseKey
   - Eingetragen ist der bisherige anon-Key aus der Fitness-App, damit alles sofort läuft.
   - Supabase schaltet diese alten Keys ab (angekündigt: Ende 2026 / Anfang 2027).
     Deshalb bald ersetzen durch den Publishable Key:
     Supabase → Project Settings → API Keys → „Publishable key“ (beginnt mit sb_publishable_…)
   - Beide Schlüssel sind öffentlich gedacht, geschützt wird über Login + Freigaben (RLS).
   - NIE den Secret Key (sb_secret_…) oder service_role-Key hier eintragen!
   ===================================================================== */
window.GUDE_APPS = {
  supabaseUrl: 'https://bjcxsnkeahymlalpwugl.supabase.co',
  supabaseKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJqY3hzbmtlYWh5bWxhbHB3dWdsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODc0NjE2MjMsImV4cCI6MjEwMzAzNzYyM30.xqdsthYQvEGOGd-FJ1A8EkAesh9jAbNM7NcA9sNsLWs'
};
