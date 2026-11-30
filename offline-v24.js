'use strict';
(() => {
  // Keep reader exit cleanup & Service Worker registration/updates active,
  // without blindly downloading all 1,619 site files (621 MB) in the background
  // while the user is loading the current book's audio on its cover page.
  document.addEventListener('click',event=>{
    if(event.target.closest('#libraryLink')){
      window.paksonReader?.state.audio?.navigation();
      window.PaksonPractice?.suspend();window.PaksonFeedback?.cancel('library');
    }
  });
  if(!('serviceWorker' in navigator)||!window.isSecureContext)return;

  const RETRY_GAP_MS=30000;
  const label=()=>document.getElementById('offlineStatus');
  const status=text=>{if(label())label().textContent=text;};
  let registration=null,lastUpdateAt=0;

  function canonicaliseHome(){
    const url=new URL(location.href);
    const home=document.body?.dataset.view==='home'||/\/(?:index|library)\.html$/.test(url.pathname)||url.pathname.endsWith('/');
    if(home&&url.searchParams.has('refresh'))history.replaceState(null,'',new URL('./home.html',url).href);
  }
  function updateRegistration(){
    if(!registration||Date.now()-lastUpdateAt<RETRY_GAP_MS)return;
    lastUpdateAt=Date.now();
    try{void Promise.resolve(registration.update()).catch(()=>{});}catch{}
  }

  navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'}).then(value=>{
    registration=value;
    canonicaliseHome();
    status('打開書本首頁會自動載入全書語音並快取。');
    updateRegistration();
  }).catch(()=>{});

  window.addEventListener('pageshow',updateRegistration);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)updateRegistration();});
})();
