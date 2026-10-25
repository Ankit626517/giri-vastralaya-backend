import { loginUser, registerUser } from '../services/auth-service.js';

export const register = async (request, response) => {
  const user = await registerUser(request.body);

  response.status(201).json({
    success: true,
    message: 'Registration successful',
    data: { user },
  });
};

export const login = async (request, response) => {
  const session = await loginUser(request.body);

  response.status(200).json({
    success: true,
    message: 'Login successful',
    data: session,
  });
};
