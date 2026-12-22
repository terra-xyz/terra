import React from 'react'
import { BuildingCard } from './BuildingCard'

/**
 * BuildingPanel - Panel displaying building information
 */
export const BuildingPanel: React.FC<{
  building: {
    name: string
    holder: string
    status: string
    area_m2: number | null
    rights_kind: string | null
  } | null
}> = ({
  building,
}) => {
  if (!building) {
    return <div className="p-6 text-center text-gray-500">No building data</div>
  }

  return (
    <div className="p-4 border rounded-md bg-white shadow">
      <BuildingCard
        name={building.name}
        holder={building.holder}
        status={building.status}
        area_m2={building.area_m2}
        rights_kind={building.rights_kind}
      />
    </div>
  )
}