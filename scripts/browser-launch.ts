export function browserLaunch(software: boolean) {
  return {
    channel: process.env.BEDLOCK_CHROMIUM ? undefined : 'chromium',
    executablePath: process.env.BEDLOCK_CHROMIUM,
    args: software
      ? ['--enable-webgl', '--ignore-gpu-blocklist', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
      : ['--enable-webgl', '--ignore-gpu-blocklist', '--use-angle=gl'],
  }
}
