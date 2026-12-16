declare module 'delatin' {
  export default class Delatin {
    constructor(data: Int16Array, width: number)
    coords: number[]
    triangles: number[]
    run(error: number): void
  }
}
