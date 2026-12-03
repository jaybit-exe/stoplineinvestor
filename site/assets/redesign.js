/* Stopline redesign motion: below-the-fold scroll reveal and ticking calculator numbers. No dependencies.
   Never blocks rendering; with prefers-reduced-motion or no IntersectionObserver it does nothing. */
(function(){
  var reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
  if(reduce)return;
  var de=document.documentElement;

  // Scroll reveal: only elements that start below the first screen are hidden, so nothing above the fold is ever delayed.
  if('IntersectionObserver' in window){
    var sel='.why>div,.sec,.tools .tc,.prose,.how,aside .card,.layout main>.card:not(:first-of-type)';
    var vh=window.innerHeight||800,els=[].slice.call(document.querySelectorAll(sel)).filter(function(el){return el.getBoundingClientRect().top>vh*0.95});
    if(els.length){
      de.classList.add('rd-js');
      var io=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting){e.target.classList.add('rv-in');io.unobserve(e.target)}})},{threshold:.06,rootMargin:'0px 0px -4% 0px'});
      els.forEach(function(el,i){el.classList.add('rv');el.style.transitionDelay=(i%4)*60+'ms';io.observe(el)});
      // safety net: never leave content hidden
      setTimeout(function(){els.forEach(function(el){el.classList.add('rv-in')})},6000);
    }
  }

  // Ticking numbers: when calculator results re-render, count each stat up/down to its new value, then restore the exact text.
  var res=document.getElementById('res')||document.getElementById('gres');
  if(res){
    var prev={},painting=false;
    var parse=function(t){var m=t.match(/-?\d[\d,]*\.?\d*/g);if(!m||m.length!==1)return null;var s=m[0],i=t.indexOf(s);var dec=(s.split('.')[1]||'').length;return{pre:t.slice(0,i),post:t.slice(i+s.length),v:parseFloat(s.replace(/,/g,'')),dec:dec,comma:s.indexOf(',')>-1}};
    var fmt=function(p,v){var s=Math.abs(v).toLocaleString('en-US',{minimumFractionDigits:p.dec,maximumFractionDigits:p.dec,useGrouping:p.comma});return p.pre.replace(/-?$/,'')+(v<0?'-':'')+s+p.post};
    new MutationObserver(function(){
      if(painting)return;
      [].forEach.call(res.querySelectorAll('.stat'),function(st){
        var lab=st.querySelector('span'),b=st.querySelector('b');if(!lab||!b)return;
        var k=lab.textContent,final=b.textContent,p=parse(final),old=prev[k];
        prev[k]=p;
        if(!p||!old||old.v===p.v)return;
        // keep sign in the prefix (e.g. "-$250"): animate magnitude only when sign is stable
        var from=old.v,to=p.v,t0=performance.now();
        b.classList.remove('tick');void b.offsetWidth;b.classList.add('tick');
        (function step(t){
          var x=Math.min(1,(t-t0)/320),e=1-Math.pow(1-x,3);
          painting=true;b.textContent=x<1?fmt(p,from+(to-from)*e):final;queueMicrotask(function(){painting=false});
          if(x<1&&b.isConnected)requestAnimationFrame(step);
        })(t0);
      });
    }).observe(res,{childList:true});
  }
})();
