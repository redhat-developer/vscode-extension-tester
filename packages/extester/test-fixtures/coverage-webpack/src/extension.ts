import { greet } from './greet';

export function activate(): string {
	return greet('World');
}

export function neverCalled(x: number): number {
	if (x > 1) {
		return x * 2;
	}
	return x;
}
