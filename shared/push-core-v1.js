/* Gemeinsame, feste Texte für Übersicht und Service Worker. Keine Freitexte im Push. */
globalThis.GudePush = (() => {
  'use strict';
  const apps={
    kochbuch:['Kochbuch','kochbuch/#wochenplan'], vokabeln:['Englisch','vokabeln/'],
    kroatisch:['Kroatisch','kroatisch/'], wwm:['WWM','WWM/WWM.html'],
    fitness:['Fitness','fitness/'], listen:['Listen','listen/'], spiele:['Spiele','spiele/']
  };
  // App, Titel, Bedingung, Nachricht
  const rules={
    english:['vokabeln','Englisch','Wenn du heute noch keine Karte bewertet hast.','Deine Englischrunde ist noch offen.'],
    croatian:['kroatisch','Kroatisch','Wenn du heute noch keine Karte bewertet hast.','Deine Kroatischrunde ist noch offen.'],
    wwm:['wwm','WWM · Tagesfrage','Nur wenn die heutige Frage noch offen ist. An spielfreien Tagen bleibt es still.','Die heutige WWM-Frage wartet auf dich.'],
    rice:['kochbuch','Reis einweichen','Wenn für morgen ein Reisgericht geplant ist.','Reis für morgen einweichen.'],
    chickpeas:['kochbuch','Kichererbsen einweichen','Mindestens 12 Stunden vorher. Dose, Glas und bereits gegarte Ware werden übersprungen, wenn angegeben.','Kichererbsen für morgen mindestens 12 Stunden einweichen.'],
    prep:['kochbuch','Vorbereitung am Vorabend','Bei Hinweisen im Rezept wie „über Nacht“ oder „auftauen lassen“.','Sieh nach, was du für morgen vorbereiten kannst.'],
    menu:['kochbuch','Essensplan für morgen','Nur wenn für morgen noch kein Gericht oder anderer Eintrag geplant ist.','Für morgen ist noch kein Essen geplant.'],
    training:['fitness','Training heute','Wenn in deinem oder im gemeinsamen Kalender ein Training steht.','Für heute ist ein Training geplant.'],
    shopping:['listen','Offene Einkäufe','Wenn auf deinen oder mit dir geteilten Listen noch Artikel offen sind.','Auf deinen Listen sind noch Einkäufe offen.']
  };
  const supported = c=>Object.hasOwn(rules,c);
  function message(codes){
    const live=[...new Set(codes.filter(supported))];
    if(codes.length===1 && codes[0]==='test') return {title:'GUDE Apps',body:'Push funktioniert auf diesem Gerät.',path:'./#erinnerungen'};
    if(!live.length)return null;
    const groups=new Set(live.map(k=>rules[k][0]));
    const one=groups.size===1 ? apps[rules[live[0]][0]] : null;
    return {
      title:one ? 'GUDE · '+one[0] : 'GUDE Apps',
      body:live.length===2 && live.includes('croatian') && live.includes('english')
        ? 'Englisch und Kroatisch sind heute noch offen.'
        :live.map(k=>rules[k][3]).join(' '),
      path:one ? one[1] : './#erinnerungen'
    };
  }
  // Nur eine zufällige Geräte-ID hinterlegen. Keine Sitzungs- oder Aboschlüssel.
  async function binding(scope,value){
    const c=await caches.open('gude-push-state-v1');
    const key=new URL('.gude-device',scope).href;
    if(value===null)return c.delete(key);
    if(value)return c.put(key,new Response(value));
    return (await c.match(key))?.text();
  }
  return {apps,rules,supported,message,binding};
})();
