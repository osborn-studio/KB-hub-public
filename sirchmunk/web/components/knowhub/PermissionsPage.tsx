'use client';
import {useEffect} from 'react';
import {useRouter} from 'next/navigation';
export default function PermissionsPage(){const router=useRouter();useEffect(()=>{const query=window.location.search;router.replace(`/organization?tab=permissions${query?`&${query.slice(1)}`:''}`);},[router]);return <p>正在打开组织与权限…</p>;}
