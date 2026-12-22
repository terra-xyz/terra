import React from 'react'
import { BuildingIcon } from 'lucide-react'

/**
 * BuildingCard - Simple proof card for buildings/houses
 */
export const BuildingCard: React.FC<{
  name: string
  holder: string
  status: string
  area_m2: number | null
  rights_kind: string | null
}> = ({
  name,
  holder,
  status,
  area_m2,
  rights_kind,
}) => {
  return (
    <div className="p-4 border rounded-md bg-white shadow">
      <BuildingIcon className="w-6 h-6 text-green-600 mb-3" />
      <h3 className="font-medium text-gray-900">{name}</h3>
      <p className="text-sm text-gray-500">Holder: {holder}</p>
      {area_m2 !== null && (
        <p className="text-sm text-gray-500">
          Area: {area_m2.toLocaleString()} m2
        </p>
      )}
      {status && (
        <p className="text-sm text-gray-500">
          Status: {status}
        </p>
      )}
      {rights_kind && (
        <p className="text-sm text-gray-500">
          Rights: {rights_kind}
        </p>
      )}
    </div>
  )
}