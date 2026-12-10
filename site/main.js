// Small improvements for the Dynity landing page. The page works without it.

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

// Copy buttons on the setup steps.
for (const button of document.querySelectorAll('.copy')) {
  button.addEventListener('click', async () => {
    const text = button.dataset.copy ?? ''
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const field = document.createElement('textarea')
      field.value = text
      field.setAttribute('readonly', '')
      field.style.position = 'fixed'
      field.style.opacity = '0'
      document.body.append(field)
      field.select()
      document.execCommand('copy')
      field.remove()
    }
    button.textContent = 'Copied'
    button.classList.add('done')
    window.setTimeout(() => {
      button.textContent = 'Copy'
      button.classList.remove('done')
    }, 1600)
  })
}

// Command filter.
const filter = document.querySelector('#cmdFilter')
const count = document.querySelector('#cmdCount')
const empty = document.querySelector('#cmdEmpty')
const groups = [...document.querySelectorAll('.cmd-group')]
const items = [...document.querySelectorAll('.cmd-list li')]

if (filter && count) {
  filter.addEventListener('input', () => {
    const query = filter.value.trim().toLowerCase()
    let shown = 0

    for (const item of items) {
      const match = !query || (item.dataset.cmd ?? '').toLowerCase().includes(query) ||
        item.textContent.toLowerCase().includes(query)
      item.hidden = !match
      if (match) shown += 1
    }

    for (const group of groups) {
      group.hidden = !group.querySelector('.cmd-list li:not([hidden])')
    }

    count.textContent = query ? `${shown} of ${items.length}` : `${items.length} commands`
    if (empty) empty.hidden = shown > 0
  })
}

// Reveal sections as they scroll in.
const targets = [...document.querySelectorAll('.card, .cmd-group, .steps li, .limits div')]
if (!reduceMotion && 'IntersectionObserver' in window) {
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      entry.target.classList.add('in')
      observer.unobserve(entry.target)
    }
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 })

  targets.forEach((target, index) => {
    target.classList.add('reveal')
    target.style.transitionDelay = `${Math.min(index % 3, 2) * 45}ms`
    observer.observe(target)
  })
}
