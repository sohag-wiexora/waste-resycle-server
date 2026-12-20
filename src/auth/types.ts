import type { Role } from '../common/constants/index.js';

/** Trusted authenticated user loaded from the Better Auth `user` collection. */
export interface AuthUser {
  id: string;
  name: string;
  email: string;
  phone?: string | null;
  role: Role;
  isActive: boolean;
  mustChangePassword: boolean;
  emailVerified: boolean;
  image?: string | null;
  imagePublicId?: string | null;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

/** Safe user shape returned by APIs (never includes credentials). */
export interface PublicUser {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: Role;
  isActive: boolean;
  mustChangePassword: boolean;
  image: string | null;
}
