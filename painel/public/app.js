// SDR David Place2u — comportamento mínimo do navegador. Sem biblioteca.
// Tema: escuro é o padrão; a escolha fica lembrada neste navegador.
(function () {
  var raiz = document.documentElement;
  var guardado = null;
  try { guardado = localStorage.getItem('tema'); } catch (e) { /* navegação privada: fica no padrão */ }
  if (guardado === 'escuro') raiz.classList.add('dark'); else raiz.classList.remove('dark'); // claro é o padrão (estilo site)

  document.addEventListener('click', function (ev) {
    var alvo = ev.target.closest ? ev.target.closest('[data-tema]') : null;
    if (alvo) {
      var escuro = raiz.classList.toggle('dark');
      try { localStorage.setItem('tema', escuro ? 'escuro' : 'claro'); } catch (e) { }
      return;
    }
    // Abas e filtros são links (?aba= e ?f=): ao trocar, a página volta para a mesma altura.
    var troca = ev.target.closest ? ev.target.closest('.abas a, .filtros a, a[data-manter-rolagem]') : null;
    if (troca) { try { sessionStorage.setItem('rolagem', location.pathname + '|' + window.scrollY); } catch (e) { } }
  });

  document.addEventListener('DOMContentLoaded', function () {
    try {
      var r = (sessionStorage.getItem('rolagem') || '').split('|');
      sessionStorage.removeItem('rolagem');
      if (r[0] === location.pathname && r[1]) window.scrollTo(0, Number(r[1]));
    } catch (e) { }
    // Busca rápida: <input class="busca" data-filtra="#id-da-tabela-ou-lista"> esconde linhas (tr ou li) que não têm o texto.
    document.querySelectorAll('input[data-filtra]').forEach(function (campo) {
      campo.addEventListener('input', function () {
        var alvo = document.querySelector(campo.getAttribute('data-filtra'));
        if (!alvo) return;
        var q = campo.value.trim().toLowerCase();
        alvo.querySelectorAll('tbody tr, li, a.item').forEach(function (linha) { linha.hidden = q !== '' && linha.textContent.toLowerCase().indexOf(q) === -1; });
      });
    });
  });
})();
