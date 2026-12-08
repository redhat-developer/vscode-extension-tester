export function greet(name: string): string {
	if (!name) {
		return 'Hello nobody';
	}
	return `Hello ${name}!`;
}
