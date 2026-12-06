(() => {
  if (!window.IntersectionObserver || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const observer = new IntersectionObserver(entries => {
    for (const {target, isIntersecting} of entries) {
      if (!isIntersecting) continue;
      target.classList.add('entering');
      observer.unobserve(target);
    }
  });
  for (const block of document.querySelectorAll('.stop-title,.stop-more,.more-title,.grid,.quote,.service-info,.service-main > .answers,.related')) {
    if (block.getBoundingClientRect().top >= innerHeight) observer.observe(block);
  }
})();
