/**
 * Error tipado del parser de Miruro: cualquier desviación del formato
 * esperado (chunk ausente, literal devalue inválido, identidad ambigua)
 * falla en voz alta para que el canary/alerta lo detecte — nunca un
 * resultado vacío silencioso.
 */
export class MiruroParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MiruroParseError'
  }
}
