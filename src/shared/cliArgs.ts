export function getCliArg(args: readonly string[], flag: string): string | undefined {
  const prefix = `${flag}=`;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === flag && i + 1 < args.length) {
      return args[i + 1];
    }
    if (arg.startsWith(prefix)) {
      return arg.slice(prefix.length);
    }
  }
  return undefined;
}

export function hasCliFlag(args: readonly string[], ...flags: string[]): boolean {
  return args.some((arg) => flags.includes(arg) || flags.some((f) => arg.startsWith(`${f}=`)));
}
