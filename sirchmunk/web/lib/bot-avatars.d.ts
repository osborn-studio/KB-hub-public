export type AvatarBot = {id:string; color?:string; avatar?:{shape?:string;image?:string}}
export function lookOf(bot:AvatarBot): {shape:string;color:string;image?:string}
export function characterMarkup(shape:string,color:string):string
export const MASK_ID:string
export const avatarVariants:{id:string;shape:string;name:string}[]
