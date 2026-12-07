import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

const alias = {
  '@core': resolve(import.meta.dirname, 'src/core'),
  '@shared': resolve(import.meta.dirname, 'src/shared')
}

// every project runs tests/setup/noNetwork.ts first: no test may reach a host off this PC
export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: 'node',
          environment: 'node',
          include: ['tests/**/*.test.ts'],
          exclude: ['tests/client/**', 'tests/perf/**'],
          setupFiles: ['tests/setup/noNetwork.ts']
        }
      },
      {
        resolve: { alias },
        test: {
          name: 'client',
          environment: 'jsdom',
          include: ['tests/client/**/*.test.{ts,tsx}'],
          // theme.css, flight.css and nav.css are read as text by the style-contract tests
          css: { include: [/theme\.css/, /flight\.css/, /nav\.css/] },
          setupFiles: ['tests/setup/noNetwork.ts', 'tests/client/setup.ts']
        }
      },
      {
        // timing tests: one file at a time, after the other projects have finished
        resolve: { alias },
        test: {
          name: 'perf',
          environment: 'node',
          include: ['tests/perf/**/*.test.ts'],
          fileParallelism: false,
          setupFiles: ['tests/setup/noNetwork.ts'],
          sequence: { groupOrder: 1 }
        }
      }
    ]
  }
})
