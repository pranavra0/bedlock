type Control = HTMLInputElement | HTMLSelectElement

export function persistControls(key: string, controls: Control[], apply: () => void) {
  const defaults = controls.map(read)
  let saved: unknown
  try { saved = JSON.parse(localStorage.getItem(key) ?? 'null') } catch { /* Use defaults. */ }

  function read(control: Control) {
    return control instanceof HTMLInputElement && control.type === 'checkbox'
      ? control.checked : control.value
  }

  function restore(values: unknown[]) {
    controls.forEach((control, index) => {
      const value = values[index]
      if (typeof value === 'boolean' && control instanceof HTMLInputElement && control.type === 'checkbox') {
        control.checked = value
      } else if (typeof value === 'string') {
        if (control instanceof HTMLSelectElement && !Array.from(control.options).some(option => option.value === value)) return
        control.value = value
      }
    })
    apply()
  }

  function save() {
    try { localStorage.setItem(key, JSON.stringify(controls.map(read))) } catch { /* Keep session values. */ }
  }

  if (Array.isArray(saved)) restore(saved)
  for (const control of controls) {
    control.addEventListener('change', save)
  }
  return {
    save,
    reset() {
      restore(defaults)
      save()
    },
  }
}
